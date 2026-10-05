import {
  AppError,
  ErrorCode,
  TranscriptionResultSchema,
  type TranscribeInput,
  type TranscriptionAdapter,
  type TranscriptionResult,
} from '@voicenotes/domain';

/** Errors from adapter calls, safe to surface as stage error codes. */
export class ProviderStageError extends Error {
  constructor(readonly stageErrorCode: string, message: string) {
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

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${input.credential}` },
          body: form,
          signal: input.signal ?? controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError('provider_unreachable', 'Provider could not be reached.');
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) throw mapHttpError(response.status);

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }

      const payload = body as {
        text?: string;
        language?: string;
        duration?: number;
        segments?: OpenAiVerboseSegment[];
      };

      const rawSegments = Array.isArray(payload.segments) ? payload.segments : [];
      if (typeof payload.text !== 'string' || rawSegments.length === 0) {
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
 * ElevenLabs Scribe adapter: POST /v1/speech-to-text/convert with xi-api-key
 * auth. Response segments carry speaker ids; normalized like every other
 * provider into the domain result.
 */
export function elevenLabsTranscriptionAdapter(): TranscriptionAdapter {
  return {
    provider: 'elevenlabs',
    async transcribe(input: TranscribeInput): Promise<TranscriptionResult> {
      const url = `${input.baseUrl.replace(/\/$/, '')}/v1/speech-to-text/convert`;
      const form = new FormData();
      const { readFile } = await import('node:fs/promises');
      const bytes = await readFile(input.audioPath);
      form.append('file', new Blob([new Uint8Array(bytes)]), 'audio');
      form.append('model_id', input.model);
      form.append('diarize', 'true');
      if (input.language && input.language !== 'auto') {
        form.append('language_code', input.language);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'xi-api-key': input.credential },
          body: form,
          signal: input.signal ?? controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError('provider_unreachable', 'Provider could not be reached.');
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) throw mapHttpError(response.status);

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned a response this integration cannot read.',
        );
      }

      const payload = body as {
        language_code?: string;
        text?: string;
        segments?: Array<{ start?: number; end?: number; text?: string; speaker_id?: string }>;
      };
      const rawSegments = Array.isArray(payload.segments) ? payload.segments : [];
      if (typeof payload.text !== 'string' || rawSegments.length === 0) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned an unexpected response shape.',
        );
      }

      const validated = TranscriptionResultSchema.safeParse({
        language: payload.language_code ?? 'unknown',
        segments: rawSegments.map((segment) => {
          const startMs = Math.max(0, Math.round((segment.start ?? 0) * 1000));
          const endCandidate = Math.round((segment.end ?? segment.start ?? 0) * 1000);
          const endMs = Math.max(startMs, endCandidate);
          return {
            startMs,
            endMs,
            text: (segment.text ?? '').trim() || payload.text!.slice(0, 200),
            speakerLabel: segment.speaker_id ?? 'speaker_1',
          };
        }),
      });
      if (!validated.success) {
        throw new ProviderStageError(
          'provider_malformed_response',
          'Provider returned timestamps or text that cannot be normalized.',
        );
      }
      return validated.data;
    },
  };
}

export function getTranscriptionAdapter(provider: string): TranscriptionAdapter | null {
  if (provider === 'openai') return openAiTranscriptionAdapter();
  if (provider === 'elevenlabs') return elevenLabsTranscriptionAdapter();
  return null;
}
