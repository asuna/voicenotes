import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processingStages } from '@voicenotes/db';
import { startApiHarness, type ApiHarness } from './harness.js';
import {
  elevenLabsTranscriptionAdapter,
  ProviderStageError,
} from '../src/modules/processing/transcription-adapters.js';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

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

describe('ElevenLabs transcription adapter contract', () => {
  const adapter = elevenLabsTranscriptionAdapter();
  const input = (scenario = '', credential = 'good-key') => ({
    audioPath: '/dev/null',
    model: 'scribe_v1',
    baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/elevenlabs`,
    credential,
    language: null,
    options: {},
    timeoutMs: 3_000,
  });

  it('groups word-level entries into speaker segments; language code normalized', async () => {
    const result = await adapter.transcribe(input());
    expect(result.language).toBe('zh');
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 1300,
      speakerLabel: 'spk_A',
      text: '大家好。',
    });
    expect(result.segments[1]).toMatchObject({
      speakerLabel: 'spk_B',
      text: '我们开始吧。',
    });
    expect(result.segments[1]!.startMs).toBeGreaterThanOrEqual(2000);
  });

  it('maps auth failure, rate limiting, timeout, and malformed shapes to safe codes', async () => {
    await expect(adapter.transcribe(input('', 'bad-key'))).rejects.toMatchObject({
      stageErrorCode: 'provider_auth_failed',
    });
    await expect(adapter.transcribe(input('ratelimited'))).rejects.toMatchObject({
      stageErrorCode: 'provider_rate_limited',
    });
    await expect(adapter.transcribe(input('slowtx'))).rejects.toMatchObject({
      stageErrorCode: 'provider_timeout',
    });
    await expect(adapter.transcribe(input('malformed'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
    await expect(adapter.transcribe(input('wrongshape'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
  }, 30_000);

  it('exposes ProviderStageError as the failure boundary', async () => {
    try {
      await adapter.transcribe(input('', 'bad-key'));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStageError);
    }
  });
});

describe('ElevenLabs transcription via the full pipeline (full-app seam)', () => {
  async function authedWithElevenLabs() {
    const client = harness.newClient();
    await client.primeCsrf();
    const init = await client.post('/api/instance/init', OWNER);
    if (init.status !== 201) throw new Error('init failed');
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'elevenlabs',
      model: 'scribe_v1',
      baseUrl: `${harness.mockProviders.baseUrl}/elevenlabs`,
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
      filename: 'elevenlabs-meeting.wav',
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

  it('transcribes through ElevenLabs with no cross-provider fallback', async () => {
    const client = await authedWithElevenLabs();
    const voiceSessionId = await uploadWav(client);

    const deadline = Date.now() + 30_000;
    let body: { session: { status: string }; transcript: { provider: string; language: string } | null } | null = null;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      body = (await detail.json()) as typeof body;
      // Poll on the derived status: the detail handler reads transcript and
      // stages in two queries, so transcript presence alone can race a commit.
      if (body!.session.status === 'completed' || body!.session.status === 'transcription_failed') break;
      if (Date.now() > deadline) throw new Error(`pipeline stalled: ${body!.session.status}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    expect(body!.session.status).toBe('completed');
    expect(body!.transcript!.provider).toBe('elevenlabs');
    expect(body!.transcript!.language).toBe('zh');

    // Stage snapshot says elevenlabs — the same session never fell back to OpenAI.
    const stages = await harness.db.select().from(processingStages);
    expect(stages).toHaveLength(1);
    expect((stages[0]!.providerSnapshot as { provider: string }).provider).toBe('elevenlabs');
  });
});
