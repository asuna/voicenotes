import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { mindMaps } from '@voicenotes/db';
import { attachMindMapTimestamps } from '@voicenotes/domain';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  const admin = harness.newClient();
  await admin.primeCsrf();
  const init = await admin.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
});

async function configuredClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed');
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
  }
  return client;
}

async function makeWav(): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  return buffer;
}

async function completedSession(
  client: ReturnType<typeof harness.newClient>,
  workspaceId?: string,
): Promise<string> {
  const contextHeaders = workspaceId ? { 'x-workspace-id': workspaceId } : {};
  const buffer = await makeWav();
  const created = await client.post(
    '/api/uploads/sessions',
    {
      filename: 'mindmap-meeting.wav',
      sizeBytes: buffer.length,
      options: { autoNote: true },
    },
    contextHeaders,
  );
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
      ...contextHeaders,
    },
    body: new Uint8Array(buffer),
  });
  expect(part.status).toBe(200);
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {}, contextHeaders);
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`, contextHeaders);
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('mind maps generated with the summary stage (full-app seam)', () => {
  it('generates the outline from the transcript when the note completes', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      mindmap: {
        root: {
          label: string;
          tMs?: number;
          children?: Array<{ label: string; tMs?: number; children?: Array<{ label: string; tMs?: number }> }>;
        };
        revision: number;
        generatedFromTranscriptRevision: number | null;
        provider: string;
        model: string;
      } | null;
      transcript: { revision: number } | null;
    };
    expect(body.mindmap).not.toBeNull();
    expect(body.mindmap!.root.label).toBe('Meeting topic');
    expect(body.mindmap!.root.children?.map((child) => child.label)).toEqual(['Overview', 'Action Items']);
    expect(body.mindmap!.revision).toBe(1);
    expect(body.mindmap!.generatedFromTranscriptRevision).toBe(body.transcript!.revision);
    expect(body.mindmap!.provider).toBe('openai');
    // Timestamps: fixture labels matching a transcript segment link to its
    // start; paraphrased labels anchor via fuzzy containment ('Overview'
    // ≈ "…begin the review") or inherit the nearest earlier anchor, so every
    // node links into the recording.
    const overview = body.mindmap!.root.children![0]!;
    const overviewChild = overview.children![0]!;
    const actionChild = body.mindmap!.root.children![1]!.children![0]!;
    expect(actionChild.label).toBe("Let's begin the review");
    expect(actionChild.tMs).toBe(2000);
    expect(overview.tMs).toBe(2000);
    expect(overviewChild.tMs).toBe(2000);

    const rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('preview regeneration refreshes the mind map and bumps the revision', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const started = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(started.status).toBe(202);

    const deadline = Date.now() + 30_000;
    for (;;) {
      const latest = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
      const body = (await latest.json()) as { preview: { status: string } | null };
      if (body.preview && body.preview.status === 'ready') break;
      if (Date.now() > deadline) throw new Error('preview generation stalled');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revision).toBeGreaterThanOrEqual(2);
  });


  it('supports manual generation on a transcription-only session', async () => {
    const client = await configuredClient();
    const buffer = await makeWav();
    const created = await client.post('/api/uploads/sessions', {
      filename: 'manual-mindmap.wav',
      sizeBytes: buffer.length,
      options: { autoNote: false },
    });
    expect(created.status).toBe(201);
    const { id: uploadId } = (await created.json()) as { id: string };
    const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${uploadId}/parts?offset=0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: new Uint8Array(buffer),
    });
    expect(part.status).toBe(200);
    const complete = await client.post(`/api/uploads/sessions/${uploadId}/complete`, {});
    const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

    // Wait for the transcription stage only; no note is produced.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      const body = (await detail.json()) as {
        stages: Array<{ stage: string; status: string }>;
        note: unknown;
        mindmap: unknown;
      };
      if (body.stages.some((stage) => stage.stage === 'transcription' && stage.status === 'succeeded')) {
        expect(body.note).toBeNull();
        expect(body.mindmap).toBeNull();
        break;
      }
      if (Date.now() > deadline) throw new Error('transcription stalled');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const generate = await client.post(`/api/sessions/${voiceSessionId}/mindmap/generate`, {});
    expect(generate.status).toBe(200);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      note: unknown;
      mindmap: { root: { label: string }; revision: number; provider: string } | null;
    };
    expect(body.note).toBeNull();
    expect(body.mindmap?.root.label).toBe('Meeting topic');
    expect(body.mindmap?.revision).toBe(1);
    const rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('manual regeneration bumps the revision of an existing mind map', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const generate = await client.post(`/api/sessions/${voiceSessionId}/mindmap/generate`, {});
    expect(generate.status).toBe(200);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { mindmap: { revision: number } | null };
    expect(body.mindmap?.revision).toBe(2);
    const rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('moves with the session to the target workspace and purges with it', async () => {
    const owner = await configuredClient();
    const me = (await (await owner.get('/api/auth/me')).json()) as { workspace: { id: string } };
    const personalWorkspaceId = me.workspace.id;

    const teamCreated = await owner.post('/api/workspaces', { name: 'Mindmap Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;

    // Upload inside the team context, then move out into the personal one.
    const voiceSessionId = await completedSession(owner, teamId);
    let rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows[0]?.workspaceId).toBe(teamId);

    const moved = await owner.post(
      `/api/sessions/${voiceSessionId}/move`,
      { targetWorkspaceId: personalWorkspaceId },
      { 'x-workspace-id': teamId },
    );
    expect(moved.status).toBe(200);
    rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows[0]?.workspaceId).toBe(personalWorkspaceId);

    // Recycle + purge removes the mind map row.
    const deleted = await owner.post(`/api/sessions/${voiceSessionId}/delete`, {});
    expect(deleted.status).toBe(200);
    const purge = await owner.post(`/api/sessions/${voiceSessionId}/purge`, {});
    expect(purge.status).toBe(200);
    rows = await harness.db.select().from(mindMaps).where(eq(mindMaps.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(0);
  });
});

describe('attachMindMapTimestamps (pure matcher)', () => {
  const segments = [
    { text: ' Good morning everyone.', startMs: 0 },
    { text: " Let's begin the review.", startMs: 2000 },
    { text: '大家确认一下发布时间。', startMs: 4000 },
  ];

  it('links labels to the earliest containing segment, ignoring punctuation and whitespace', () => {
    const tree = attachMindMapTimestamps(
      {
        label: 'Meeting',
        children: [
          { label: "Let's begin the review" },
          { label: '发布时间' },
          { label: 'good  morning everyone!' },
          { label: 'q' },
          { label: 'missing topic' },
        ],
      },
      segments,
    );
    expect(tree.children![0]!.tMs).toBe(2000);
    expect(tree.children![1]!.tMs).toBe(4000);
    expect(tree.children![2]!.tMs).toBe(0);
    // A one-character label is too weak a signal; unmatched labels inherit the
    // nearest earlier anchor (previous sibling), so every node stays linked.
    expect(tree.children![3]!.tMs).toBe(0);
    expect(tree.children![4]!.tMs).toBe(0);
  });

  it('picks the earliest segment when several contain the label', () => {
    const tree = attachMindMapTimestamps(
      { label: 'review' },
      [
        { text: 'second review mention', startMs: 5000 },
        { text: 'first review', startMs: 1500 },
      ],
    );
    expect(tree.tMs).toBe(1500);
  });
  it('anchors paraphrased labels by bigram containment', () => {
    const tree = attachMindMapTimestamps(
      { label: '季度路线图' },
      [{ text: '接下来我们过一下季度的路线图安排。', startMs: 42000 }],
    );
    expect(tree.tMs).toBe(42000);
  });

  it('prefers the most similar segment; ties break to the earliest', () => {
    const tree = attachMindMapTimestamps(
      { label: 'review roadmap' },
      [
        { text: 'vaguely related roadmap talk', startMs: 1000 },
        { text: 'roadmap review recap', startMs: 3000 },
        { text: 'roadmap review recap', startMs: 6000 },
      ],
    );
    // 'review roadmap' is never a verbatim substring, so fuzzy wins; the
    // strongest containment (0.917) beats the weaker 0.583, and the equal
    // later segment loses to the earlier one.
    expect(tree.tMs).toBe(3000);
  });

  it('inherits the nearest earlier anchor when nothing matches', () => {
    const tree = attachMindMapTimestamps(
      {
        label: 'alpha',
        children: [{ label: 'alpha details' }, { label: 'totally unrelated' }, { label: 'also unrelated' }],
      },
      [{ text: 'alpha alpha alpha', startMs: 5000 }],
    );
    expect(tree.tMs).toBe(5000);
    expect(tree.children![0]!.tMs).toBe(5000);
    expect(tree.children![1]!.tMs).toBe(5000);
    expect(tree.children![2]!.tMs).toBe(5000);
  });

  it('falls back to the first segment for an unanchored root; no segments means no anchors', () => {
    expect(attachMindMapTimestamps({ label: 'nothing matches' }, [{ text: 'alpha', startMs: 7000 }]).tMs).toBe(7000);
    const empty = attachMindMapTimestamps({ label: 'topic', children: [{ label: 'sub' }] }, []);
    expect(empty.tMs).toBeUndefined();
    expect(empty.children![0]!.tMs).toBeUndefined();
  });
});