import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { startApiHarness, type ApiHarness } from './harness.js';
import {
  elevenLabsTranscriptionAdapter,
  microsoftTranscriptionAdapter,
  assemblyAiTranscriptionAdapter,
  openAiTranscriptionAdapter,
  ProviderStageError,
} from '../src/modules/processing/transcription-adapters.js';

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
describe('OpenAI adapter hotword biasing', () => {
  let server: Server;
  let captured: string;
  let url: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        captured = raw;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          text: 'ok',
          language: 'en',
          segments: [{ start: 0, end: 2, text: 'a' }],
        }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends workspace hotwords as the whisper prompt field', async () => {
    const adapter = openAiTranscriptionAdapter();
    await adapter.transcribe({
      model: 'whisper-1',
      language: null,
      options: {},
      timeoutMs: 3_000,
      baseUrl: url,
      credential: 'good-key',
      audioPath: '/dev/null',
      hotwords: 'VoiceNotes\n张伟\n间位麻醉',
    });
    expect(captured).toContain('name="prompt"');
    expect(captured).toContain('VoiceNotes');
    expect(captured).toContain('间位麻醉');
  });

  it('omits the prompt field when no hotwords are configured', async () => {
    captured = '';
    const adapter = openAiTranscriptionAdapter();
    await adapter.transcribe({
      model: 'whisper-1',
      language: null,
      options: {},
      timeoutMs: 3_000,
      baseUrl: url,
      credential: 'good-key',
      audioPath: '/dev/null',
    });
    expect(captured).not.toContain('name="prompt"');
  });
});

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

  it('enforces the budget even when a cancel signal is attached', async () => {
    // Regression: a caller signal used to displace the budget entirely.
    const cancel = new AbortController();
    await expect(
      adapter.transcribe({ ...input('slow'), timeoutMs: 300, signal: cancel.signal }),
    ).rejects.toMatchObject({ stageErrorCode: 'provider_timeout' });
  }, 15_000);

  it('exposes ProviderStageError as the failure boundary', async () => {
    try {
      await adapter.transcribe(input('', 'bad-key'));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStageError);
    }
  });
});


describe('Microsoft MAI-Transcribe adapter contract', () => {
  const adapter = microsoftTranscriptionAdapter();
  const base = {
    model: 'mai-transcribe-2',
    language: 'en',
    options: { diarize: true, expectedSpeakers: 2, transcribeStyle: 'clean' },
    timeoutMs: 3_000,
  };

  function input(scenario = '', credential = 'good-key') {
    return {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/microsoft`,
      credential,
      audioPath: '/dev/null',
    };
  }

  it('normalizes phrase timestamps, speakers, and locale', async () => {
    const result = await adapter.transcribe(input());
    expect(result.language).toBe('en-US');
    expect(result.segments).toEqual([
      {
        startMs: 0,
        endMs: 2_000,
        text: 'Good morning everyone.',
        speakerLabel: 'speaker_0',
      },
      {
        startMs: 2_000,
        endMs: 4_500,
        text: 'Let us begin the review.',
        speakerLabel: 'speaker_1',
      },
    ]);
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
});

/**
 * ElevenLabs Scribe adapter contract: word-level grouping, and the
 * silent-audio outcomes the real API returns for short/quiet recordings.
 */
describe('ElevenLabs Scribe transcription adapter contract', () => {
  const adapter = elevenLabsTranscriptionAdapter();
  const base = { model: 'scribe_v2', language: null, options: {}, timeoutMs: 3_000 };

  function input(scenario = '', credential = 'good-key') {
    return {
      ...base,
      baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/elevenlabs`,
      credential,
      audioPath: '/dev/null', // the mock never reads the audio bytes
    };
  }

  it('groups word entries into speaker/punctuation segments and keeps language', async () => {
    const result = await adapter.transcribe(input());
    expect(result.language).toBe('zh');
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 1300,
      text: '大家好。',
      speakerLabel: 'spk_A',
    });
    expect(result.segments[1]).toMatchObject({
      startMs: 2200,
      endMs: 4300,
      text: '我们开始吧。',
      speakerLabel: 'spk_B',
    });
  });

  it('classifies a 200 with empty words (silent audio) as provider_no_speech', async () => {
    await expect(adapter.transcribe(input('nospeech'))).rejects.toMatchObject({
      stageErrorCode: 'provider_no_speech',
    });
  });

  it('classifies spacing/audio_event-only words as provider_no_speech', async () => {
    await expect(adapter.transcribe(input('audioeventonly'))).rejects.toMatchObject({
      stageErrorCode: 'provider_no_speech',
    });
  });

  it('falls back to a single audio-length span when only plain text is returned', async () => {
    const result = await adapter.transcribe(input('textonly'));
    expect(result.language).toBe('en');
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 12_500,
      text: 'Hello there.',
      speakerLabel: 'speaker_1',
    });
  });

  it('keeps genuinely unexpected shapes as provider_malformed_response', async () => {
    await expect(adapter.transcribe(input('wrongshape'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
  });
});

/**
 * AssemblyAI adapter contract: upload → submit → poll, with utterances
 * normalized into the shared segment model and provider errors mapped safely.
 */
describe('AssemblyAI transcription adapter contract', () => {
  const adapter = assemblyAiTranscriptionAdapter();
  const base = { model: 'assemblyai-stt-3-7', language: null, options: {}, timeoutMs: 5_000 };

  function input(scenario = '', credential = 'good-key', overrides: Record<string, unknown> = {}) {
    return {
      ...base,
      ...overrides,
      baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/assemblyai`,
      credential,
      audioPath: '/dev/null', // the mock never reads the audio bytes
    };
  }

  it('normalizes utterance speaker labels and millisecond spans', async () => {
    const result = await adapter.transcribe(input());
    expect(result.language).toBe('en');
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({
      startMs: 0,
      endMs: 2_000,
      text: 'Good morning everyone.',
      speakerLabel: 'speaker_A',
    });
    expect(result.segments[1]).toMatchObject({
      startMs: 2_000,
      endMs: 4_500,
      text: 'Let us begin the review.',
      speakerLabel: 'speaker_B',
    });
  });

  it('classifies a completed job with no text as provider_no_speech', async () => {
    await expect(adapter.transcribe(input('nouspeech'))).rejects.toMatchObject({
      stageErrorCode: 'provider_no_speech',
    });
  });

  it('maps an errored job to a safe invalid-request code', async () => {
    await expect(adapter.transcribe(input('failsjob'))).rejects.toMatchObject({
      stageErrorCode: 'provider_invalid_request',
    });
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
});
