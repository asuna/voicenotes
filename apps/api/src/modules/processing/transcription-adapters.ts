import {
  AppError,
  ErrorCode,
  TranscriptionResultSchema,
  type TranscribeInput,
  type TranscriptionAdapter,
  type TranscriptionResult,
} from '@voicenotes/domain';
import {
  isAbortError,
  logProviderBody,
  networkErrorDetail,
  providerFetch,
  providerSignal,
  readProviderJson,
  type ProviderJson,
} from '../../lib/provider-call.js';

/** Errors from adapter calls, safe to surface as stage error codes. `detail`
 * carries a short network/diagnostic hint (a fetch error code such as
 * ECONNRESET) that the attempt summary appends — never a provider body. What the
 * provider actually answered lives only in the opt-in log (`VN_DEBUG_PROVIDER`,
 * see `lib/provider-call.ts`), which is why these messages stay generic. */
export class ProviderStageError extends Error {
  constructor(
    readonly stageErrorCode: string,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'ProviderStageError';
  }
}

function mapHttpError(status: number): ProviderStageError {
  if (status === 401 || status === 403) {
    return new ProviderStageError('provider_auth_failed', 'Provider rejected the credential.');
  }
  if (status === 429) {
    return new ProviderStageError('provider_rate_limited', 'Provider is rate limiting requests.');
  }
  if (status >= 500) {
    return new ProviderStageError('provider_unreachable', 'Provider reported a server error.');
  }
  return new ProviderStageError(
    'provider_invalid_request',
    `Provider rejected the request (HTTP ${status}).`,
  );
}

interface OpenAiVerboseSegment {
  start?: number;
  end?: number;
  text?: string;
  speaker?: string;
}

/**
 * OpenAI transcription adapter: POST /audio/transcriptions with
 * response_format=verbose_json, normalized into the domain result. Provider
 * response shapes never leak past this boundary.
 */
export function openAiTranscriptionAdapter(): TranscriptionAdapter {
  return {
    provider: 'openai',
    async transcribe(input: TranscribeInput): Promise<TranscriptionResult> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/audio/transcriptions`;
      const form = new FormData();
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(input.audioPath);
      form.append('file', new Blob([new Uint8Array(bytes)]), 'audio');
      form.append('model', input.model);
      form.append('response_format', 'verbose_json');
      if (input.language && input.language !== 'auto') {
        form.append('language', input.language);
      }
      // Vocabulary biasing: Whisper's prompt steers recognition toward
      // workspace hotwords (product names, jargon, rare spellings).
      if (input.hotwords) {
        form.append('prompt', input.hotwords);
      }

      // Budget + cancel combined: the timeout must not be displaced by the
      // stage's cancel signal, and AbortSignal.timeout covers the body read.
      const call = { operation: 'transcription', provider: 'openai', model: input.model };
      const signal = providerSignal(input.timeoutMs, input.signal);
      let response: Response;
      try {
        response = await providerFetch(call, url, {
          method: 'POST',
          headers: { authorization: `Bearer ${input.credential}` },
          body: form,
          signal,
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
      }

      if (!response.ok) throw mapHttpError(response.status);

      let parsed: ProviderJson;
      try {
        parsed = await readProviderJson(response, call);
      } catch (error) {
        // A budget that expires while the body streams is a timeout, not a
        // malformed response.
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      if (!parsed.readable) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const body = parsed.body;

      const payload = body as {
        text?: string;
        language?: string;
        duration?: number;
        segments?: OpenAiVerboseSegment[];
      };

      const rawSegments = Array.isArray(payload.segments) ? payload.segments : [];
      if (typeof payload.text !== 'string' || rawSegments.length === 0) {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }

      const validated = TranscriptionResultSchema.safeParse({
        language: payload.language ?? 'unknown',
        segments: rawSegments.map((segment) => {
          const startMs = Math.max(0, Math.round((segment.start ?? 0) * 1000));
          const endCandidate = Math.round((segment.end ?? segment.start ?? 0) * 1000);
          const endMs = Math.max(startMs, endCandidate);
          return {
            startMs,
            endMs,
            text: (segment.text ?? '').trim() || payload.text!.slice(0, 200),
            // Whisper carries no diarization; every segment belongs to one voice.
            speakerLabel: segment.speaker ?? `speaker_1`,
          };
        }),
      });
      if (!validated.success) {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned timestamps or text that cannot be normalized.',
        );
      }
      return validated.data;
    },
  };
}

/**
 * ElevenLabs Scribe adapter: POST /v1/speech-to-text with xi-api-key auth.
 * The API returns WORD-level entries ({start, end, text, speaker_id, type});
 * they are grouped into segments at speaker changes or sentence-ending
 * punctuation so downstream keeps the same segment model as OpenAI.
 */
interface ScribeWord {
  start?: number;
  end?: number;
  text?: string;
  speaker_id?: string;
  type?: string;
}

function groupScribeWords(words: ScribeWord[]): Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> {
  const segments: Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> = [];
  let current: { startMs: number; endMs: number; parts: string[]; speakerLabel: string } | null = null;

  const flush = (): void => {
    if (current && current.parts.length > 0) {
      segments.push({
        startMs: current.startMs,
        endMs: current.endMs,
        text: current.parts.join('').trim(),
        speakerLabel: current.speakerLabel,
      });
    }
    current = null;
  };

  for (const word of words) {
    const isWord = word.type === undefined || word.type === 'word';
    const text = (word.text ?? '').replace(/\s+/g, ' ');
    if (!isWord || text.trim() === '') {
      // spacing / punctuation-only entries attach to the current segment
      if (current && text !== '') {
        current.parts.push(text);
        const spacingEnd = Math.round((word.end ?? word.start ?? 0) * 1000);
        if (spacingEnd > 0) current.endMs = Math.max(current.endMs, spacingEnd);
      }
      continue;
    }
    const startMs = Math.max(0, Math.round((word.start ?? 0) * 1000));
    const endMs = Math.max(startMs, Math.round((word.end ?? word.start ?? 0) * 1000));
    const speakerLabel = word.speaker_id ?? 'speaker_1';

    const sentenceEnd = /[.!?。！？]$/.test(text);
    const speakerChanged = current !== null && current.speakerLabel !== speakerLabel;

    if (current === null || speakerChanged) {
      flush();
      current = { startMs, endMs, parts: [text], speakerLabel };
    } else {
      current.parts.push(text);
      current.endMs = Math.max(current.endMs, endMs);
    }
    if (sentenceEnd) flush();
  }
  flush();
  return segments;
}

export function elevenLabsTranscriptionAdapter(): TranscriptionAdapter {
  return {
    provider: 'elevenlabs',
    async transcribe(input: TranscribeInput): Promise<TranscriptionResult> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/v1/speech-to-text`;
      const form = new FormData();
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(input.audioPath);
      // ElevenLabs infers the container from the filename — keep the extension.
      const extension = input.audioPath.includes('.') ? input.audioPath.split('.').pop()! : 'mp3';
      form.append('file', new Blob([new Uint8Array(bytes)]), `audio.${extension}`);
      form.append('model_id', input.model);
      form.append('diarize', input.options.diarize === false ? 'false' : 'true');
      if (input.language && input.language !== 'auto') {
        form.append('language_code', input.language);
      }
      const speakersHint = typeof input.options.expectedSpeakers === 'number' ? input.options.expectedSpeakers : undefined;
      if (speakersHint) form.append('num_speakers', String(speakersHint));

      // Budget + cancel combined: the timeout must not be displaced by the
      // stage's cancel signal, and AbortSignal.timeout covers the body read.
      const call = { operation: 'transcription', provider: 'elevenlabs', model: input.model };
      const signal = providerSignal(input.timeoutMs, input.signal);
      let response: Response;
      try {
        response = await providerFetch(call, url, {
          method: 'POST',
          headers: { 'xi-api-key': input.credential },
          body: form,
          signal,
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
      }

      if (!response.ok) throw mapHttpError(response.status);

      let parsed: ProviderJson;
      try {
        parsed = await readProviderJson(response, call);
      } catch (error) {
        // A budget that expires while the body streams is a timeout, not a
        // malformed response.
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      if (!parsed.readable) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const body = parsed.body;

      const payload = body as {
        language_code?: string;
        text?: string;
        audio_duration_secs?: number;
        words?: ScribeWord[];
        segments?: Array<{ start?: number; end?: number; text?: string; speaker_id?: string }>;
      };

      let normalized: Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> = [];
      if (Array.isArray(payload.words) && payload.words.length > 0) {
        normalized = groupScribeWords(payload.words);
      } else if (Array.isArray(payload.segments)) {
        normalized = payload.segments.map((segment) => ({
          startMs: Math.max(0, Math.round((segment.start ?? 0) * 1000)),
          endMs: Math.max(0, Math.round((segment.end ?? segment.start ?? 0) * 1000)),
          text: (segment.text ?? '').trim(),
          speakerLabel: segment.speaker_id ?? 'speaker_1',
        }));
      }

      if (normalized.length === 0) {
        // A 200 without usable word timings is not a malformed response: the
        // Scribe API returns empty `words` for silent or too-faint audio (and
        // may carry only spacing/audio_event entries). A plain `text` without
        // timings still yields one audio-length span so transcription proceeds.
        const looksLikeScribe = typeof payload.text === 'string' || Array.isArray(payload.words);
        const plainText = looksLikeScribe ? (payload.text ?? '').trim() : '';
        if (plainText !== '') {
          const durationMs = Math.max(0, Math.round((payload.audio_duration_secs ?? 0) * 1000));
          normalized = [{ startMs: 0, endMs: durationMs, text: plainText, speakerLabel: 'speaker_1' }];
        } else if (looksLikeScribe) {
          logProviderBody('provider_body_unexpected', call, body);
          throw new ProviderStageError(
            'provider_no_speech',
            'Provider heard no recognizable speech; the recording may be silent or too faint.',
          );
        } else {
          logProviderBody('provider_body_unexpected', call, body);
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned an unexpected response shape.',
          );
        }
      }

      const validated = TranscriptionResultSchema.safeParse({
        language: payload.language_code ?? 'unknown',
        segments: normalized.filter((segment) => segment.text !== ''),
      });
      if (!validated.success || validated.data.segments.length === 0) {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned timestamps or text that cannot be normalized.',
        );
      }
      return validated.data;
    },
  };
}
interface MicrosoftTranscriptionPhrase {
  offsetMilliseconds?: number;
  durationMilliseconds?: number;
  text?: string;
  speaker?: string | number;
  locale?: string;
}

/**
 * Microsoft MAI-Transcribe adapter: Azure Speech fast transcription with
 * enhancedMode enabled, normalized from phrase-level millisecond timestamps.
 */
export function microsoftTranscriptionAdapter(): TranscriptionAdapter {
  return {
    provider: 'microsoft',
    async transcribe(input: TranscribeInput): Promise<TranscriptionResult> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`;
      const form = new FormData();
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(input.audioPath);
      const extension = input.audioPath.includes('.') ? input.audioPath.split('.').pop()! : 'wav';
      form.append('audio', new Blob([new Uint8Array(bytes)]), `audio.${extension}`);

      const transcribeStyle = input.options.transcribeStyle;
      const modelOptions: Record<string, string> = { timestamps: 'segment' };
      if (transcribeStyle === 'clean' || transcribeStyle === 'verbatim') {
        modelOptions.transcribeStyle = transcribeStyle;
      }
      const model = input.model.toLowerCase() === 'mai-transcribe-2' ? 'MAI-Transcribe-2' : input.model;
      const definition: Record<string, unknown> = {
        enhancedMode: { enabled: true, model, modelOptions },
      };
      if (input.language && input.language !== 'auto') {
        definition.locales = [input.language];
      }
      if (input.options.diarize !== false) {
        const diarization: Record<string, unknown> = { enabled: true };
        const expectedSpeakers = input.options.expectedSpeakers;
        if (
          typeof expectedSpeakers === 'number' &&
          Number.isInteger(expectedSpeakers) &&
          expectedSpeakers >= 2 &&
          expectedSpeakers <= 35
        ) {
          diarization.maxSpeakers = expectedSpeakers;
        }
        definition.diarization = diarization;
      }
      form.append('definition', JSON.stringify(definition));

      // Budget + cancel combined: the timeout must not be displaced by the
      // stage's cancel signal, and AbortSignal.timeout covers the body read.
      const call = { operation: 'transcription', provider: 'microsoft', model: input.model };
      const signal = providerSignal(input.timeoutMs, input.signal);
      let response: Response;
      try {
        response = await providerFetch(call, url, {
          method: 'POST',
          headers: { 'Ocp-Apim-Subscription-Key': input.credential },
          body: form,
          signal,
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
      }

      if (!response.ok) throw mapHttpError(response.status);

      let parsed: ProviderJson;
      try {
        parsed = await readProviderJson(response, call);
      } catch (error) {
        // A budget that expires while the body streams is a timeout, not a
        // malformed response.
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      if (!parsed.readable) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const body = parsed.body;

      const payload = body as {
        phrases?: MicrosoftTranscriptionPhrase[];
      };
      if (!Array.isArray(payload.phrases) || payload.phrases.length === 0) {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }

      const segments = payload.phrases
        .map((phrase) => {
          const startMs = Math.max(0, Math.round(phrase.offsetMilliseconds ?? 0));
          const durationMs = Math.max(0, Math.round(phrase.durationMilliseconds ?? 0));
          return {
            startMs,
            endMs: startMs + durationMs,
            text: (phrase.text ?? '').trim(),
            speakerLabel:
              phrase.speaker === undefined || phrase.speaker === null
                ? 'speaker_1'
                : `speaker_${String(phrase.speaker)}`,
          };
        })
        .filter((segment) => segment.text !== '');
      const firstLocale = payload.phrases.find((phrase) => typeof phrase.locale === 'string')?.locale;
      const validated = TranscriptionResultSchema.safeParse({
        language: firstLocale ?? (input.language && input.language !== 'auto' ? input.language : 'unknown'),
        segments,
      });
      if (!validated.success || validated.data.segments.length === 0) {
        logProviderBody('provider_body_unexpected', call, body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned timestamps or text that cannot be normalized.',
        );
      }
      return validated.data;
    },
  };
}
interface AssemblyAiWord {
  start?: number;
  end?: number;
  text?: string;
}

interface AssemblyAiUtterance {
  speaker?: string;
  start?: number;
  end?: number;
  text?: string;
}

/** Groups word timings into sentence-sized segments when diarization is off. */
function groupAssemblyAiWords(
  words: AssemblyAiWord[],
): Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> {
  const segments: Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> = [];
  let current: { startMs: number; endMs: number; parts: string[] } | null = null;

  const flush = (): void => {
    if (current && current.parts.length > 0) {
      segments.push({ ...current, text: current.parts.join(' ').trim(), speakerLabel: 'speaker_1' });
    }
    current = null;
  };

  for (const word of words) {
    const text = (word.text ?? '').trim();
    if (text === '') continue;
    const startMs = Math.max(0, Math.round(word.start ?? 0));
    const endMs = Math.max(startMs, Math.round(word.end ?? word.start ?? 0));
    // A long pause reads as a paragraph break even without punctuation.
    const gap = current !== null && startMs - current.endMs > 1_500;
    if (current === null || gap) {
      flush();
      current = { startMs, endMs, parts: [text] };
    } else {
      current.parts.push(text);
      current.endMs = Math.max(current.endMs, endMs);
    }
    if (/[.!?。！？]$/.test(text)) flush();
  }
  flush();
  return segments;
}

/** Waits between poll attempts; the shared budget/cancel signal aborts it. */
function pollDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * AssemblyAI transcription adapter: upload the bytes to /v2/upload, submit
 * /v2/transcript with the returned URL, then poll until the job completes.
 * Utterances (speaker labels) normalize to the same segment model as the other
 * adapters — provider payloads never cross this boundary.
 */
export function assemblyAiTranscriptionAdapter(): TranscriptionAdapter {
  const provider = 'assemblyai';
  const pollIntervalMs = 2_000;

  return {
    provider,
    async transcribe(input: TranscribeInput): Promise<TranscriptionResult> {
      const base = input.baseUrl.replace(/\/$/, '');
      const call = { operation: 'transcription', provider, model: input.model };
      const signal = providerSignal(input.timeoutMs, input.signal);
      const authorization = { authorization: input.credential };

      const callProvider = async (url: string, init: RequestInit): Promise<Response> => {
        try {
          return await providerFetch(call, url, { ...init, signal });
        } catch (error) {
          if (isAbortError(error)) {
            throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
          }
          throw new ProviderStageError(
            'provider_unreachable',
            'Provider could not be reached.',
            networkErrorDetail(error),
          );
        }
      };

      const readBody = async (response: Response): Promise<ProviderJson> => {
        try {
          return await readProviderJson(response, call);
        } catch (error) {
          // A budget that expires while the body streams is a timeout, not a
          // malformed response.
          if (isAbortError(error)) {
            throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
          }
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned a response this integration cannot read.',
          );
        }
      };

      // 1. Upload the media. AssemblyAI only transcribes hosted audio, so the
      //    local file is staged first and addressed by the returned URL.
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(input.audioPath);
      const uploadResponse = await callProvider(`${base}/v2/upload`, {
        method: 'POST',
        headers: { ...authorization, 'content-type': 'application/octet-stream' },
        body: new Blob([new Uint8Array(bytes)]),
      });
      if (!uploadResponse.ok) throw mapHttpError(uploadResponse.status);
      const uploaded = await readBody(uploadResponse);
      if (!uploaded.readable) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }
      const audioUrl = (uploaded.body as { upload_url?: unknown }).upload_url;
      if (typeof audioUrl !== 'string' || audioUrl === '') {
        logProviderBody('provider_body_unexpected', call, uploaded.body);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }

      // 2. Submit the transcription job.
      const definition: Record<string, unknown> = {
        audio_url: audioUrl,
        // A comma-separated list maps to the provider's model array (the first
        // entry is used when all of them are available).
        speech_models: input.model
          .split(',')
          .map((model) => model.trim())
          .filter((model) => model !== ''),
      };
      if (input.language && input.language !== 'auto') {
        definition.language_code = input.language;
      }
      if (input.options.diarize !== false) {
        definition.speaker_labels = true;
        if (
          typeof input.options.expectedSpeakers === 'number' &&
          Number.isInteger(input.options.expectedSpeakers) &&
          input.options.expectedSpeakers >= 2 &&
          input.options.expectedSpeakers <= 10
        ) {
          definition.speakers_expected = input.options.expectedSpeakers;
        }
      }
      // Workspace hotwords bias recognition toward product names and jargon.
      if (input.hotwords) {
        const terms = input.hotwords
          .split('\n')
          .map((term) => term.trim())
          .filter((term) => term !== '');
        if (terms.length > 0) definition.keyterms_prompt = terms;
      }

      const submitResponse = await callProvider(`${base}/v2/transcript`, {
        method: 'POST',
        headers: { ...authorization, 'content-type': 'application/json' },
        body: JSON.stringify(definition),
      });
      if (!submitResponse.ok) throw mapHttpError(submitResponse.status);
      const submitted = await readBody(submitResponse);
      const transcriptId = submitted.readable
        ? (submitted.body as { id?: unknown }).id
        : undefined;
      if (typeof transcriptId !== 'string' || transcriptId === '') {
        logProviderBody('provider_body_unexpected', call, submitted.readable ? submitted.body : undefined);
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }

      // 3. Poll until the job settles; the shared budget bounds the whole call.
      for (;;) {
        const pollResponse = await callProvider(`${base}/v2/transcript/${encodeURIComponent(transcriptId)}`, {
          method: 'GET',
          headers: authorization,
        });
        if (!pollResponse.ok) throw mapHttpError(pollResponse.status);
        const polled = await readBody(pollResponse);
        if (!polled.readable) {
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned a response this integration cannot read.',
          );
        }
        const payload = polled.body as {
          status?: string;
          text?: string;
          language_code?: string;
          audio_duration?: number;
          utterances?: AssemblyAiUtterance[];
          words?: AssemblyAiWord[];
          error?: unknown;
        };

        if (payload.status === 'completed') {
          return normalizeAssemblyAiResult(payload, input.language ?? null, call);
        }
        if (payload.status === 'error') {
          logProviderBody('provider_body_unexpected', call, payload);
          throw new ProviderStageError(
            'provider_invalid_request',
            'Provider could not transcribe this recording.',
          );
        }
        if (payload.status !== 'queued' && payload.status !== 'processing') {
          logProviderBody('provider_body_unexpected', call, payload);
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned an unexpected response shape.',
          );
        }
        try {
          await pollDelay(pollIntervalMs, signal);
        } catch (error) {
          if (isAbortError(error)) {
            throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
          }
          throw error;
        }
      }
    },
  };
}

function normalizeAssemblyAiResult(
  payload: {
    text?: string;
    language_code?: string;
    audio_duration?: number;
    utterances?: AssemblyAiUtterance[];
    words?: AssemblyAiWord[];
  },
  requestedLanguage: string | null,
  call: { operation: string; provider?: string; model?: string },
): TranscriptionResult {
  let segments: Array<{ startMs: number; endMs: number; text: string; speakerLabel: string }> = [];

  if (Array.isArray(payload.utterances) && payload.utterances.length > 0) {
    segments = payload.utterances
      .map((utterance) => {
        const startMs = Math.max(0, Math.round(utterance.start ?? 0));
        const endMs = Math.max(startMs, Math.round(utterance.end ?? utterance.start ?? 0));
        return {
          startMs,
          endMs,
          text: (utterance.text ?? '').trim(),
          speakerLabel: utterance.speaker ? `speaker_${utterance.speaker}` : 'speaker_1',
        };
      })
      .filter((segment) => segment.text !== '');
  } else if (Array.isArray(payload.words) && payload.words.length > 0) {
    segments = groupAssemblyAiWords(payload.words);
  }

  if (segments.length === 0) {
    const text = (payload.text ?? '').trim();
    if (text === '') {
      logProviderBody('provider_body_unexpected', call, payload);
      throw new ProviderStageError(
        'provider_no_speech',
        'Provider heard no recognizable speech; the recording may be silent or too faint.',
      );
    }
    segments = [
      {
        startMs: 0,
        endMs: Math.max(0, Math.round((payload.audio_duration ?? 0) * 1000)),
        text,
        speakerLabel: 'speaker_1',
      },
    ];
  }

  const validated = TranscriptionResultSchema.safeParse({
    language:
      payload.language_code ??
      (requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : 'unknown'),
    segments,
  });
  if (!validated.success) {
    logProviderBody('provider_body_unexpected', call, payload);
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned timestamps or text that cannot be normalized.',
    );
  }
  return validated.data;
}
export function getTranscriptionAdapter(provider: string): TranscriptionAdapter | null {
  if (provider === 'openai') return openAiTranscriptionAdapter();
  if (provider === 'elevenlabs') return elevenLabsTranscriptionAdapter();
  if (provider === 'microsoft') return microsoftTranscriptionAdapter();
  if (provider === 'assemblyai') return assemblyAiTranscriptionAdapter();
  return null;
}
