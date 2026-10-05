import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { openAiTranscriptionAdapter, ProviderStageError } from '../src/modules/processing/transcription-adapters.js';

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

/** Adapter contract against the controlled mock endpoint. */
describe('OpenAI transcription adapter contract', () => {
  const adapter = openAiTranscriptionAdapter();
  const base = { model: 'whisper-1', language: null, options: {}, timeoutMs: 3_000 }; // mock slow path delays 6s

  function input(scenario = '', credential = 'good-key') {
    return {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/openai/v1`,
      credential,
      audioPath: '/dev/null', // the mock never reads the audio bytes
    };
  }

  it('normalizes segments, speakers, and language; never leaks the raw payload', async () => {
    const result = await adapter.transcribe(input());
    expect(result.language).toBe('en');
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 2000,
      speakerLabel: 'spk_0',
    });
    expect(result.segments[1]!.endMs).toBeGreaterThan(result.segments[1]!.startMs);
    expect(JSON.stringify(result)).not.toContain('verbose_json');
    expect(JSON.stringify(result)).not.toContain('"task"');
  });

  it('maps auth failure, rate limiting, timeout, and malformed shapes to safe codes', async () => {
    await expect(adapter.transcribe(input('', 'bad-key'))).rejects.toMatchObject({
      stageErrorCode: 'provider_auth_failed',
    });
    await expect(adapter.transcribe(input('ratelimited'))).rejects.toMatchObject({
      stageErrorCode: 'provider_rate_limited',
    });
    await expect(adapter.transcribe(input('slow'))).rejects.toMatchObject({
      stageErrorCode: 'provider_timeout',
    });
    await expect(adapter.transcribe(input('malformed'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
    await expect(adapter.transcribe(input('wrongshape'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
  }, 30_000);

  it('exposes ProviderStageError as the failure boundary type', async () => {
    try {
      await adapter.transcribe(input('', 'bad-key'));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStageError);
    }
  });
});
