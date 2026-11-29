import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { notes } from '@voicenotes/db';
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

async function configuredClient(): Promise<ReturnType<typeof harness.newClient>> {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed');
  for (const capability of ['transcription', 'summary', 'embedding'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model:
        capability === 'transcription'
          ? 'whisper-1'
          : capability === 'summary'
            ? 'gpt-4o-mini'
            : 'text-embedding-3-small',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
  }
  return client;
}

async function signedInClient(): Promise<ReturnType<typeof harness.newClient>> {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed');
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
  filename = 'ask-meeting.wav',
): Promise<string> {
  const buffer = await makeWav();
  const created = await client.post('/api/uploads/sessions', {
    filename,
    sizeBytes: buffer.length,
    options: { autoNote: true },
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
    },
    body: new Uint8Array(buffer),
  });
  expect(part.status).toBe(200);
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

interface SseFrame {
  event: string;
  data: Record<string, unknown>;
}

function parseSse(body: string): SseFrame[] {
  return body
    .split('\n\n')
    .map((frame) => frame.trim())
    .filter(Boolean)
    .map((frame) => {
      const event = /^event: (.+)$/m.exec(frame)?.[1] ?? 'message';
      const data = /^data: (.+)$/m.exec(frame)?.[1] ?? '{}';
      return { event, data: JSON.parse(data) as Record<string, unknown> };
    });
}

function answerText(frames: SseFrame[]): string {
  return frames
    .filter((frame) => frame.event === 'delta')
    .map((frame) => String(frame.data.text ?? ''))
    .join('');
}

async function chunkCount(): Promise<number> {
  const rows = await harness.db.execute(sql`select count(*)::int as count from ask_chunks`);
  return (rows[0] as unknown as { count: number }).count;
}

describe('Ask AI (full-app seam)', () => {
  it('streams a grounded answer for one session with numbered sources', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    const response = await client.post(`/api/sessions/${voiceSessionId}/ask`, {
      question: 'What did the team review?',
    });
    expect(response.status).toBe(200);
    const frames = parseSse(await response.text());

    expect(frames[0]).toMatchObject({ event: 'status', data: { phase: 'retrieving' } });
    const sourcesFrame = frames.find((frame) => frame.event === 'sources');
    expect(sourcesFrame).toBeDefined();
    expect(sourcesFrame!.data.mode).toBe('keyword');
    const sources = sourcesFrame!.data.sources as Array<{
      index: number;
      kind: string;
      voiceSessionId: string;
      sessionTitle: string;
      excerpt: string;
      startMs?: number;
    }>;
    expect(sources.length).toBeGreaterThan(0);
    expect(sources[0]!.index).toBe(1);
    expect(sources.every((source) => source.voiceSessionId === voiceSessionId)).toBe(true);
    expect(sources.some((source) => source.kind === 'transcript')).toBe(true);
    expect(sources.some((source) => typeof source.startMs === 'number')).toBe(true);

    expect(answerText(frames)).toBe('This is the mock answer. [1] [2]');
    expect(frames.at(-1)?.event).toBe('done');
  });

  it('anchors a note passage to the recording moment it paraphrases', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);

    // The mock note is unrelated to the mock transcript, so give it a line the
    // transcript actually said; ask sources carry the moment for note passages.
    await harness.db
      .update(notes)
      .set({ plaintext: 'Overview\n• Let us begin the review.\n• The pipeline ships next week.' })
      .where(eq(notes.voiceSessionId, voiceSessionId));

    const response = await client.post(`/api/sessions/${voiceSessionId}/ask`, {
      question: 'What did the review start with?',
    });
    expect(response.status).toBe(200);
    const sources = parseSse(await response.text()).find((frame) => frame.event === 'sources')!.data
      .sources as Array<{ kind: string; startMs?: number; excerpt: string }>;
    const noteSource = sources.find((source) => source.kind === 'note');
    expect(noteSource).toBeDefined();
    // "Let us begin the review" vs "Let's begin the review." at 2 s.
    expect(noteSource!.startMs).toBe(2_000);
  });

  it('answers workspace questions from the sessions that match the question', async () => {
    const client = await configuredClient();
    const budgetSession = await completedSession(client, 'budget-kickoff.wav');
    const hiringSession = await completedSession(client, 'hiring-sync.wav');
    const renamedBudget = await client.patch(`/api/sessions/${budgetSession}`, {
      title: 'Budget planning for next quarter',
    });
    expect(renamedBudget.status).toBe(200);
    const renamedHiring = await client.patch(`/api/sessions/${hiringSession}`, {
      title: 'Hiring sync',
    });
    expect(renamedHiring.status).toBe(200);

    const response = await client.post('/api/ask', { question: 'What did we decide about the budget?' });
    expect(response.status).toBe(200);
    const frames = parseSse(await response.text());
    const sourcesFrame = frames.find((frame) => frame.event === 'sources');
    expect(sourcesFrame).toBeDefined();
    expect(sourcesFrame!.data.mode).toBe('keyword');
    const sources = sourcesFrame!.data.sources as Array<{ voiceSessionId: string }>;
    expect(sources.some((source) => source.voiceSessionId === budgetSession)).toBe(true);
    expect(answerText(frames)).toBe('This is the mock answer. [1] [2]');
    expect(frames.at(-1)?.event).toBe('done');
  });

  it('indexes the workspace lazily in vector mode and can drop the index', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);
    const saved = await client.put('/api/workspace/ask-settings', { retrievalMode: 'vector' });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ retrievalMode: 'vector' });

    const response = await client.post('/api/ask', { question: 'What did they review?' });
    expect(response.status).toBe(200);
    const frames = parseSse(await response.text());
    expect(frames.some((frame) => frame.event === 'status' && frame.data.phase === 'indexing')).toBe(true);
    const sourcesFrame = frames.find((frame) => frame.event === 'sources');
    expect(sourcesFrame).toBeDefined();
    expect(sourcesFrame!.data.mode).toBe('vector');
    const sources = sourcesFrame!.data.sources as Array<{ voiceSessionId: string }>;
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.some((source) => source.voiceSessionId === voiceSessionId)).toBe(true);
    expect(answerText(frames)).toBe('This is the mock answer. [1] [2]');

    const afterFirstAsk = await chunkCount();
    expect(afterFirstAsk).toBeGreaterThan(0);
    // A second ask reuses the index instead of embedding the workspace again.
    const second = await client.post('/api/ask', { question: 'Summarize the review.' });
    expect(second.status).toBe(200);
    await second.text();
    expect(await chunkCount()).toBe(afterFirstAsk);

    const reindexed = await client.post('/api/workspace/ask-reindex', {});
    expect(reindexed.status).toBe(200);
    expect(((await reindexed.json()) as { deleted: number }).deleted).toBe(afterFirstAsk);
    expect(await chunkCount()).toBe(0);
  });

  it('moves Ask AI vectors with the session', async () => {
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);
    await client.put('/api/workspace/ask-settings', { retrievalMode: 'vector' });
    const indexed = await client.post('/api/ask', { question: 'What did they review?' });
    expect(indexed.status).toBe(200);
    await indexed.text();
    expect(await chunkCount()).toBeGreaterThan(0);

    const created = await client.post('/api/workspaces', { name: 'Ask target team' });
    expect(created.status).toBe(201);
    const { id: targetWorkspaceId } = (await created.json()) as { id: string };
    const moved = await client.post(`/api/sessions/${voiceSessionId}/move`, { targetWorkspaceId });
    expect(moved.status).toBe(200);

    const rows = (await harness.db.execute(
      sql`select workspace_id from ask_chunks where voice_session_id = ${voiceSessionId}`,
    )) as unknown as Array<{ workspace_id: string }>;
    expect(rows.length).toBeGreaterThan(0);
    // The source workspace must not keep retrievable vectors for this session.
    expect(rows.every((row) => row.workspace_id === targetWorkspaceId)).toBe(true);
  });

  it('reports configuration problems with stable codes', async () => {
    const signedIn = await signedInClient();
    expect(await (await signedIn.get('/api/workspace/ask-settings')).json()).toEqual({
      retrievalMode: 'keyword',
    });
    const invalid = await signedIn.put('/api/workspace/ask-settings', { retrievalMode: 'magic' });
    expect(invalid.status).toBe(400);

    // Complete a session while providers exist, then remove them: the answer
    // path must fail as a normal HTTP error before SSE takes over the socket.
    const client = await configuredClient();
    const voiceSessionId = await completedSession(client);
    for (const capability of ['transcription', 'summary', 'embedding']) {
      const removed = await client.delete(
        `/api/settings/provider-configs?scope=instance&capability=${capability}`,
      );
      expect(removed.status).toBe(200);
    }
    const noProvider = await client.post(`/api/sessions/${voiceSessionId}/ask`, {
      question: 'What happened?',
    });
    expect(noProvider.status).toBe(409);
    const errorBody = (await noProvider.json()) as {
      error: { code: string; details?: { reason?: string } };
    };
    expect(errorBody.error.code).toBe('provider_not_configured');
    expect(errorBody.error.details?.reason).toBe('provider_not_configured');

    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    const unauthorized = await anonymous.post(`/api/sessions/${voiceSessionId}/ask`, {
      question: 'What happened?',
    });
    expect(unauthorized.status).toBe(401);

    // Summary configured but no embedding provider: vector mode fails in-band
    // after the status event, so the browser still gets a readable error.
    const summary = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(summary.status).toBe(200);
    await client.put('/api/workspace/ask-settings', { retrievalMode: 'vector' });
    const vector = await client.post('/api/ask', { question: 'What did they review?' });
    expect(vector.status).toBe(200);
    const frames = parseSse(await vector.text());
    expect(frames[0]).toMatchObject({ event: 'status', data: { phase: 'retrieving' } });
    expect(frames.at(-1)).toMatchObject({
      event: 'error',
      data: { code: 'provider_not_configured' },
    });
    expect(frames.some((frame) => frame.event === 'delta')).toBe(false);
  });
});

