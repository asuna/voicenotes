import type { EmbeddingAdapter, EmbeddingInput } from '@voicenotes/domain';
import { ProviderStageError } from '../processing/transcription-adapters.js';

const EMBEDDING_TIMEOUT_MS = 60_000;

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

interface EmbeddingResponse {
  data?: Array<{ embedding?: unknown }>;
}

function openAiEmbeddingAdapter(provider: string): EmbeddingAdapter {
  return {
    provider,
    async embed(input: EmbeddingInput): Promise<number[][]> {
      if (input.texts.length === 0) return [];
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        input.timeoutMs > 0 ? input.timeoutMs : EMBEDDING_TIMEOUT_MS,
      );
      const onAbort = () => controller.abort();
      input.signal?.addEventListener('abort', onAbort);
      try {
        const response = await fetch(`${input.baseUrl.replace(/\/$/, '')}/embeddings`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.credential}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ model: input.model, input: input.texts }),
          signal: controller.signal,
        });
        if (!response.ok) throw mapHttpError(response.status);
        const body = (await response.json().catch(() => null)) as EmbeddingResponse | null;
        const rows = body?.data;
        if (!Array.isArray(rows) || rows.length !== input.texts.length) {
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned an unexpected embedding response.',
          );
        }
        return rows.map((row) => {
          const vector = row?.embedding;
          if (
            !Array.isArray(vector) ||
            vector.length === 0 ||
            !vector.every((value) => typeof value === 'number' && Number.isFinite(value))
          ) {
            throw new ProviderStageError(
              'provider_malformed_response',
              'Provider returned an unexpected embedding response.',
            );
          }
          return vector as number[];
        });
      } catch (error) {
        if (error instanceof ProviderStageError) throw error;
        if (error instanceof Error && error.name === 'AbortError') {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError('provider_unreachable', 'Provider could not be reached.');
      } finally {
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}

export function getEmbeddingAdapter(provider: string): EmbeddingAdapter | null {
  if (provider === 'openai') return openAiEmbeddingAdapter('openai');
  if (provider === 'openai-compatible') return openAiEmbeddingAdapter('openai-compatible');
  return null;
}

export interface ChatStreamInput {
  model: string;
  baseUrl: string;
  credential: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  timeoutMs: number;
  signal?: AbortSignal;
}

interface ChatStreamChunk {
  choices?: Array<{ delta?: { content?: unknown } }>;
}

/**
 * Streams one grounded answer from an OpenAI-compatible chat endpoint. Deltas
 * are handed to `onDelta` as they arrive; the caller owns the transport (SSE
 * to the browser) and never receives a buffered string from here.
 */
export async function streamChatAnswer(
  input: ChatStreamInput,
  onDelta: (text: string) => void,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  const onAbort = () => controller.abort();
  input.signal?.addEventListener('abort', onAbort);
  try {
    const response = await fetch(`${input.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.credential}`,
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model: input.model,
        stream: true,
        messages: input.messages,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw mapHttpError(response.status);
    if (!response.body) {
      throw new ProviderStageError(
        'provider_malformed_response',
        'Provider returned an empty response stream.',
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            finished = true;
            break;
          }
          if (data) {
            let parsed: ChatStreamChunk;
            try {
              parsed = JSON.parse(data) as ChatStreamChunk;
            } catch {
              // Providers occasionally interleave keep-alive comments; skip them.
              parsed = {};
            }
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta !== '') onDelta(delta);
          }
        }
        newline = buffer.indexOf('\n');
      }
    }
    await reader.cancel().catch(() => undefined);
  } catch (error) {
    if (error instanceof ProviderStageError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
    }
    throw new ProviderStageError('provider_unreachable', 'Provider could not be reached.');
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
  }
}
