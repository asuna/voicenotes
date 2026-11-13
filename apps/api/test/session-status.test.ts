import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

let harness: ApiHarness;
const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

/**
 * Stale failure indicators: after a summary regeneration succeeds (or a
 * retranscribe fails while the transcript is intact), no surface may keep
 * showing transcription/note failure badges.
 */

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

type TestClient = ReturnType<typeof harness.newClient>;

async function configureProvider(capability: 'transcription' | 'summary', scenario = '') {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status === 409) {
    // Instance already initialized (second configure within a test): sign in.
    const login = await client.post('/api/auth/login', OWNER);
    if (login.status !== 200) throw new Error('login failed');
  } else if (init.status !== 201) {
    throw new Error('init failed');
  }
  const save = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability,
    provider: 'openai',
    model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
    baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/openai/v1`,
    credential: 'good-key',
  });
  if (save.status !== 200) throw new Error('provider config failed: ' + (await save.text()));
  return client;
}

async function uploadWav(client: TestClient): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post('/api/uploads/sessions', {
    filename: 'status-meeting.wav',
    sizeBytes: buffer.length,
  });
  const { id } = (await created.json()) as { id: string };
  await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
    },
    body: new Uint8Array(buffer),
  });
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
  expect(complete.status).toBe(201);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

async function pollSessionStatus(
  client: TestClient,
  voiceSessionId: string,
  status: string,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { session: { status: string } };
    if (body.session.status === status) return;
    if (Date.now() > deadline) {
      throw new Error(`session never reached ${status}: ${JSON.stringify(body.session)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function listStatus(client: TestClient, voiceSessionId: string): Promise<string> {
  const list = await client.get('/api/sessions');
  const body = (await list.json()) as { sessions: Array<{ id: string; status: string }> };
  const row = body.sessions.find((session) => session.id === voiceSessionId);
  expect(row, 'session missing from list').toBeTruthy();
  return row!.status;
}

describe('session status staleness after regeneration (full-app seam)', () => {
  it('a failed retranscribe does not keep the session marked transcription_failed', async () => {
    const client = await configureProvider('transcription');
    await configureProvider('summary');

    const voiceSessionId = await uploadWav(client);
    await pollSessionStatus(client, voiceSessionId, 'completed');

    // Retranscribe against a broken provider: the attempt fails but the
    // existing transcript stays intact.
    await configureProvider('transcription', 'ratelimited');
    const retranscribed = await client.post(`/api/sessions/${voiceSessionId}/transcription/retranscribe`, {
      transcriptLanguage: 'auto',
      speakerMode: 'auto',
      expectedSpeakers: null,
    });
    expect(retranscribed.status).toBe(200);
    const stageDeadline = Date.now() + 30_000;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      const body = (await detail.json()) as { stages: Array<{ stage: string; status: string }> };
      const stage = body.stages.find((candidate) => candidate.stage === 'transcription');
      if (stage?.status === 'failed') break;
      if (Date.now() > stageDeadline) {
        throw new Error(`transcription never failed: ${JSON.stringify(body.stages)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      stages: Array<{ stage: string; status: string; lastErrorCode: string | null }>;
      transcript: { revision: number } | null;
    };
    const transcriptionStage = body.stages.find((stage) => stage.stage === 'transcription');
    expect(transcriptionStage?.status).toBe('failed');
    expect(transcriptionStage?.lastErrorCode).toBe('provider_rate_limited');
    // The transcript survived the failed attempt, so the session is NOT stuck
    // on transcription_failed — the note (already generated) stands.
    expect(body.transcript).not.toBeNull();
    expect(body.session.status).toBe('completed');
    expect(await listStatus(client, voiceSessionId)).toBe('completed');
  });

  it('accepting a regenerated note preview clears a stale failed summary stage', async () => {
    const client = await configureProvider('transcription');
    await configureProvider('summary', 'ratelimited');

    const voiceSessionId = await uploadWav(client);
    // Auto-note fails on the rate-limited summary provider.
    await pollSessionStatus(client, voiceSessionId, 'note_failed');

    // Regeneration goes through the preview flow; the provider now works.
    await configureProvider('summary');
    const created = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(created.status).toBe(202);

    const deadline = Date.now() + 30_000;
    let previewId: string | undefined;
    for (;;) {
      const latest = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
      const body = (await latest.json()) as { preview: { id: string; status: string } | null };
      if (body.preview?.status === 'ready') {
        previewId = body.preview.id;
        break;
      }
      if (Date.now() > deadline) throw new Error(`preview never became ready: ${JSON.stringify(body)}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const accepted = await client.post(`/api/sessions/${voiceSessionId}/note-preview/${previewId}/accept`, {});
    expect(accepted.status).toBe(200);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      stages: Array<{ stage: string; purpose: string | null; status: string; lastErrorCode: string | null }>;
      note: unknown;
    };
    expect(body.note).not.toBeNull();
    const currentSummary = body.stages.find(
      (stage) => stage.stage === 'summary' && stage.purpose === 'current',
    );
    expect(currentSummary?.status).toBe('succeeded');
    expect(currentSummary?.lastErrorCode).toBeNull();
    expect(body.session.status).toBe('completed');
    expect(await listStatus(client, voiceSessionId)).toBe('completed');
  });
});
