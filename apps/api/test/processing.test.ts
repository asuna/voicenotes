import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processingAttempts, processingStages, transcripts } from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

let harness: ApiHarness;
const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

async function authed(options: { providerScenario?: string; provider?: 'openai' | 'microsoft' } = {}) {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  const scenarioPrefix = options.providerScenario ? `/${options.providerScenario}` : '';
  const provider = options.provider ?? 'openai';
  const save = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability: 'transcription',
    provider,
    model: provider === 'microsoft' ? 'MAI-Transcribe-2' : 'whisper-1',
    baseUrl:
      provider === 'microsoft'
        ? `${harness.mockProviders.baseUrl}${scenarioPrefix}/microsoft`
        : `${harness.mockProviders.baseUrl}${scenarioPrefix}/openai/v1`,
    credential: 'good-key',
  });
  if (save.status !== 200) throw new Error(`provider config failed: ${save.status}`);
  return client;
}

async function uploadWav(client: ReturnType<typeof harness.newClient>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post('/api/uploads/sessions', {
    filename: 'chain-meeting.wav',
    sizeBytes: buffer.length,
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const part = await fetch(
    `${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`,
    {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: new Uint8Array(buffer),
    },
  );
  expect(part.status).toBe(200);
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
  expect(complete.status).toBe(201);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

async function waitForStage(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  status: string,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      stages: Array<{ stage: string; status: string }>;
    };
    const stage = body.stages.find((candidate) => candidate.stage === 'transcription');
    if (stage?.status === status || body.session.status === status) return;
    if (Date.now() > deadline) {
      throw new Error(`stage never reached ${status}: ${JSON.stringify(body.stages)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

describe('transcription processing (full-app seam)', () => {
  it('runs the upload → transcription vertical chain end to end', async () => {
    const client = await authed();
    const voiceSessionId = await uploadWav(client);

    // Status shows the queued pipeline immediately after upload.
    const queued = ((await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      session: { status: string };
    }).session.status;
    expect(['queued_transcription', 'transcribing', 'completed']).toContain(queued);

    await waitForStage(client, voiceSessionId, 'succeeded');

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      transcript: {
        language: string;
        provider: string;
        model: string;
        segments: Array<{ text: string; speaker: string | null; startMs: number; endMs: number }>;
      } | null;
    };
    expect(body.session.status).toBe('completed');
    expect(body.transcript).not.toBeNull();
    expect(body.transcript!.provider).toBe('openai');
    expect(body.transcript!.model).toBe('whisper-1');
    expect(body.transcript!.language).toBe('en');
    expect(body.transcript!.segments).toHaveLength(2);
    // Timestamps are valid non-negative ordered integers in milliseconds.
    for (const segment of body.transcript!.segments) {
      expect(segment.startMs).toBeGreaterThanOrEqual(0);
      expect(segment.endMs).toBeGreaterThanOrEqual(segment.startMs);
      expect(Number.isInteger(segment.startMs)).toBe(true);
      expect(segment.text.length).toBeGreaterThan(0);
      expect(segment.speaker).toBeTruthy();
    }

    // The transcription stage succeeded; its attempt succeeded too.
    // (Auto-note may add a summary stage/attempt; autoNote defaults to true.)
    const stages = await harness.db.select().from(processingStages);
    const transcriptionStage = stages.find((stage) => stage.stage === 'transcription')!;
    expect(transcriptionStage.status).toBe('succeeded');
    const attempts = await harness.db.select().from(processingAttempts);
    expect(attempts[0]!.status).toBe('succeeded');
    expect(attempts[0]!.provider).toBe('openai');
  });


  it('runs Microsoft MAI-Transcribe through the same processing pipeline', async () => {
    const client = await authed({ provider: 'microsoft' });
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      transcript: {
        provider: string;
        model: string;
        language: string;
        segments: Array<{ speaker: string | null; startMs: number; endMs: number }>;
      } | null;
    };
    expect(body.transcript).toMatchObject({
      provider: 'microsoft',
      model: 'MAI-Transcribe-2',
      language: 'en-US',
    });
    expect(body.transcript!.segments).toHaveLength(2);
    expect(body.transcript!.segments.map((segment) => segment.speaker)).toEqual(['speaker_0', 'speaker_1']);

    const attempts = await harness.db.select().from(processingAttempts);
    expect(attempts[0]).toMatchObject({ provider: 'microsoft', model: 'MAI-Transcribe-2', status: 'succeeded' });
  });

  it('retries the primary twice, then hands the run to the fallback provider', async () => {
    const client = await authed({ providerScenario: 'unreachable' });
    // AssemblyAI is the configured fallback: the primary can never answer.
    const fallback = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      role: 'fallback',
      provider: 'assemblyai',
      model: 'assemblyai-stt-3-7',
      baseUrl: `${harness.mockProviders.baseUrl}/assemblyai`,
      credential: 'good-key',
    });
    expect(fallback.status).toBe(200);

    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      transcript: { provider: string; model: string; language: string; segments: Array<{ text: string }> } | null;
    };
    expect(body.transcript).toMatchObject({ provider: 'assemblyai', model: 'assemblyai-stt-3-7', language: 'en' });
    expect(body.transcript!.segments).toHaveLength(2);

    const stages = await harness.db.select().from(processingStages);
    const transcriptionStage = stages.find((stage) => stage.stage === 'transcription')!;
    expect(transcriptionStage.status).toBe('succeeded');
    expect(transcriptionStage.failureCount).toBe(2);
    expect(transcriptionStage.providerSnapshot).toMatchObject({ provider: 'assemblyai', role: 'fallback' });

    const attempts = await harness.db.select().from(processingAttempts);
    const transcriptionAttempts = attempts
      .filter((attempt) => attempt.stageId === transcriptionStage.id)
      .sort((a, b) => a.attemptNumber - b.attemptNumber);
    expect(transcriptionAttempts.map((attempt) => [attempt.provider, attempt.status])).toEqual([
      ['openai', 'failed'],
      ['openai', 'failed'],
      ['assemblyai', 'succeeded'],
    ]);
  }, 40_000);

  it('keeps the transcript single-row and status truthful when a job is delivered twice', async () => {
    const client = await authed();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');

    // Simulate a duplicate queue delivery of the same stage.
    const stageRows = await harness.db.select().from(processingStages);
    const { executeProcessingJob } = await import('../src/modules/processing/processing.service.js');
    await executeProcessingJob(
      { db: harness.db, mediaStore: harness.mediaStore, cipher: harness.cipher },
      {
        idempotencyKey: stageRows[0]!.id,
        stageId: stageRows[0]!.id,
        voiceSessionId,
        stage: 'transcription',
      },
    );

    const rows = await harness.db.select().from(transcripts);
    expect(rows).toHaveLength(1);
    const attempts = await harness.db.select().from(processingAttempts);
    expect(attempts).toHaveLength(1); // duplicate delivery did not create attempt #2
    const stages = await harness.db.select().from(processingStages);
    expect(stages[0]!.status).toBe('succeeded');
  });

  it('fails safely on provider auth errors and keeps the error summary clean', async () => {
    // Save a config that validates against a second key… we need the wrong key
    // at execution time. Validate-then-swap is prevented by design, so instead
    // point the config at the mock with a bad key stored directly.
    const client = harness.newClient();
    await client.primeCsrf();
    await client.post('/api/instance/init', OWNER);
    // The API refuses to save a config that fails validation, so persist the
    // broken config directly at the storage layer (same ciphertext machinery).
    const ciphertext = harness.cipher.encrypt('wrong-key');
    const { providerConfigs } = await import('@voicenotes/db');
    await harness.db.insert(providerConfigs).values({
      id: '11111111-1111-7111-8111-111111111111',
      configKey: 'instance',
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credentialCiphertext: ciphertext,
      options: {},
    });

    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'failed');

    const rows = await harness.db.select().from(processingStages);
    expect(rows[0]!.status).toBe('failed');
    expect(rows[0]!.lastErrorCode).toBe('provider_auth_failed');
    // Safe summary: actionable text, no provider payload, no credential.
    expect(rows[0]!.lastErrorSummary).not.toContain('wrong-key');
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      transcript: unknown;
    };
    expect(body.session.status).toBe('transcription_failed');
    expect(body.transcript).toBeNull();
  });

  it('maps provider rate limiting to a stable stage error', async () => {
    const client = await authed({ providerScenario: 'ratelimited' });
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'failed');
    const rows = await harness.db.select().from(processingStages);
    expect(rows[0]!.lastErrorCode).toBe('provider_rate_limited');
  });
});
