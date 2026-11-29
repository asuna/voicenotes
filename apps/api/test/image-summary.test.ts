import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import {
  imageSummaries,
  processingAttempts,
  processingStages,
  voiceSessions,
} from '@voicenotes/db';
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

async function configuredClient(summaryBase = 'openai') {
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
      baseUrl: `${harness.mockProviders.baseUrl}/${summaryBase}/v1`,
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

async function uploadWav(
  client: ReturnType<typeof harness.newClient>,
  filename: string,
  autoNote: boolean,
  workspaceId?: string,
): Promise<string> {
  const contextHeaders = workspaceId ? { 'x-workspace-id': workspaceId } : {};
  const buffer = await makeWav();
  const created = await client.post(
    '/api/uploads/sessions',
    { filename, sizeBytes: buffer.length, options: { autoNote } },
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
  return voiceSessionId;
}

async function completedSession(
  client: ReturnType<typeof harness.newClient>,
  workspaceId?: string,
): Promise<string> {
  const voiceSessionId = await uploadWav(client, 'image-summary-meeting.wav', true, workspaceId);

  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`, contextHeaders(workspaceId));
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function contextHeaders(workspaceId?: string): Record<string, string> {
  return workspaceId ? { 'x-workspace-id': workspaceId } : {};
}

describe('image summaries generated with the summary stage (full-app seam)', () => {
  it('generates the poster from the transcript when the note completes', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      imageSummary: {
        payload: {
          headline: string;
          layout: string;
          palette: string;
          stats: Array<{ value: string; label: string }>;
          quotes: string[];
          actions: string[];
          sections: Array<{
            heading: string;
            items: Array<string | { text: string; detail?: string }>;
          }>;
        };
        revision: number;
        generatedFromTranscriptRevision: number | null;
        provider: string;
        model: string;
      } | null;
      transcript: { revision: number } | null;
    };
    expect(body.imageSummary).not.toBeNull();
    expect(body.imageSummary!.payload.headline).toBe('Meeting topic');
    expect(body.imageSummary!.payload.layout).toBe('stack');
    expect(body.imageSummary!.payload.palette).toBe('indigo');
    expect(body.imageSummary!.payload.stats).toEqual([{ value: '2', label: 'Decisions' }]);
    expect(body.imageSummary!.payload.quotes).toEqual(["Let's begin the review"]);
    expect(body.imageSummary!.payload.actions).toEqual([
      'Confirm the release window',
      'Draft the rollout checklist',
    ]);
    expect(body.imageSummary!.payload.sections.map((section) => section.heading)).toEqual([
      'Overview',
      'Decisions',
    ]);
    expect(body.imageSummary!.payload.sections[0]!.items).toEqual([
      { text: 'Team reviewed the pipeline', detail: 'Owner follow-ups recorded' },
      { text: 'Rollout checklist drafted', detail: 'Every item has an owner' },
    ]);
    expect(body.imageSummary!.revision).toBe(1);
    expect(body.imageSummary!.generatedFromTranscriptRevision).toBe(body.transcript!.revision);
    expect(body.imageSummary!.provider).toBe('openai');

    const rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('preview regeneration refreshes the poster and bumps the revision', async () => {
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

    const rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revision).toBeGreaterThanOrEqual(2);
  });

  it('supports manual generation on a transcription-only session', async () => {
    const client = await configuredClient();
    const voiceSessionId = await uploadWav(client, 'manual-image-summary.wav', false);

    // Wait for the transcription stage only; no note is produced.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      const body = (await detail.json()) as {
        stages: Array<{ stage: string; status: string }>;
        note: unknown;
        imageSummary: unknown;
      };
      if (body.stages.some((stage) => stage.stage === 'transcription' && stage.status === 'succeeded')) {
        expect(body.note).toBeNull();
        expect(body.imageSummary).toBeNull();
        break;
      }
      if (Date.now() > deadline) throw new Error('transcription stalled');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(200);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      note: unknown;
      imageSummary: { payload: { headline: string }; revision: number; provider: string } | null;
    };
    expect(body.note).toBeNull();
    expect(body.imageSummary?.payload.headline).toBe('Meeting topic');
    expect(body.imageSummary?.revision).toBe(1);
    const rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('manual regeneration bumps the revision and changes the poster style', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const before = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      imageSummary: { payload: { layout: string; palette: string } } | null;
    };
    expect(before.imageSummary?.payload.layout).toBe('stack');

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(200);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      imageSummary: { revision: number; payload: { layout: string; palette: string } } | null;
    };
    expect(body.imageSummary?.revision).toBe(2);
    // The mock keeps asking for stack/indigo; the server still rotates, so a
    // regenerated session never shows the card it just replaced.
    expect(body.imageSummary?.payload.layout).toBe('split');
    expect(body.imageSummary?.payload.palette).toBe('teal');
    const rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('generates even when a summary stage was left pending by a lost job', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    // A queue hint can be lost (Redis reset, failed enqueue): the stage row
    // stays pending with nobody working on it and must not lock the card.
    await harness.db
      .update(processingStages)
      .set({ status: 'pending', cancelRequestedAt: null, updatedAt: new Date(Date.now() - 20 * 60 * 1000) })
      .where(
        and(
          eq(processingStages.voiceSessionId, voiceSessionId),
          eq(processingStages.stage, 'summary'),
          eq(processingStages.purpose, 'current'),
        ),
      );

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(200);
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { imageSummary: { revision: number } | null };
    expect(body.imageSummary?.revision).toBe(2);
  });

  it('still refuses while the note stage is genuinely running', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);
    const stageRows = await harness.db
      .select({ id: processingStages.id })
      .from(processingStages)
      .where(
        and(
          eq(processingStages.voiceSessionId, voiceSessionId),
          eq(processingStages.stage, 'summary'),
          eq(processingStages.purpose, 'current'),
        ),
      );
    const stageId = stageRows[0]!.id;
    await harness.db
      .update(processingStages)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(processingStages.id, stageId));
    await harness.db.insert(processingAttempts).values({
      id: '33333333-3333-7333-8333-333333333333',
      stageId,
      attemptNumber: 2,
      idempotencyKey: `${stageId}:2`,
      status: 'running',
      provider: 'openai',
      model: 'gpt-4o-mini',
      leaseExpiresAt: new Date(Date.now() + 60_000),
    });

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(409);
    const failure = (await generate.json()) as { error?: { details?: { reason?: string } } };
    expect(failure.error?.details?.reason).toBe('stage_active');
  });

  it('ignores a note preview that is still generating', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);
    const sessionRows = await harness.db
      .select({ workspaceId: voiceSessions.workspaceId })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    await harness.db.insert(processingStages).values({
      id: '44444444-4444-7444-8444-444444444444',
      voiceSessionId,
      workspaceId: sessionRows[0]!.workspaceId,
      stage: 'summary',
      purpose: 'preview',
      status: 'pending',
    });

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(200);
  });

  it('conflicts with no_poster when the provider returns no poster content', async () => {
    // /echoterms/ echoes the prompt back as note content and ships no poster.
    const client = await configuredClient('echoterms');
    const voiceSessionId = await uploadWav(client, 'no-poster.wav', false);
    const deadline = Date.now() + 30_000;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      const body = (await detail.json()) as { stages: Array<{ stage: string; status: string }> };
      if (body.stages.some((stage) => stage.stage === 'transcription' && stage.status === 'succeeded')) break;
      if (Date.now() > deadline) throw new Error('transcription stalled');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const generate = await client.post(`/api/sessions/${voiceSessionId}/image-summary/generate`, {});
    expect(generate.status).toBe(409);
    const failure = (await generate.json()) as { error?: { details?: { reason?: string } } };
    expect(failure.error?.details?.reason).toBe('no_poster');
  });

  it('404s on an unknown session id', async () => {
    const client = await configuredClient();
    const generate = await client.post(
      '/api/sessions/00000000-0000-4000-8000-000000000000/image-summary/generate',
      {},
    );
    expect(generate.status).toBe(404);
  });

  it('moves with the session to the target workspace and purges with it', async () => {
    const owner = await configuredClient();
    const me = (await (await owner.get('/api/auth/me')).json()) as { workspace: { id: string } };
    const personalWorkspaceId = me.workspace.id;

    const teamCreated = await owner.post('/api/workspaces', { name: 'Poster Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;

    // Upload inside the team context, then move out into the personal one.
    const voiceSessionId = await completedSession(owner, teamId);
    let rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows[0]?.workspaceId).toBe(teamId);

    const moved = await owner.post(
      `/api/sessions/${voiceSessionId}/move`,
      { targetWorkspaceId: personalWorkspaceId },
      { 'x-workspace-id': teamId },
    );
    expect(moved.status).toBe(200);
    rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows[0]?.workspaceId).toBe(personalWorkspaceId);

    // Recycle + purge removes the poster row.
    const deleted = await owner.post(`/api/sessions/${voiceSessionId}/delete`, {});
    expect(deleted.status).toBe(200);
    const purge = await owner.post(`/api/sessions/${voiceSessionId}/purge`, {});
    expect(purge.status).toBe(200);
    rows = await harness.db
      .select()
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(0);
  });
});
