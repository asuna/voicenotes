import type { EmbeddingAdapter, EmbeddingInput } from '@voicenotes/domain';
import {
  isAbortError,
  logProviderBody,
  networkErrorDetail,
  providerFetch,
  providerSignal,
  readProviderJson,
} from '../../lib/provider-call.js';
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
      const call = { operation: 'embedding', provider, model: input.model };
      const signal = providerSignal(
        input.timeoutMs > 0 ? input.timeoutMs : EMBEDDING_TIMEOUT_MS,
        input.signal,
      );
      try {
        const response = await providerFetch(call, `${input.baseUrl.replace(/\/$/, '')}/embeddings`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.credential}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ model: input.model, input: input.texts }),
          signal,
        });
        if (!response.ok) throw mapHttpError(response.status);
        const parsed = await readProviderJson(response, call);
        if (!parsed.readable) {
          throw new ProviderStageError(
            'provider_malformed_response',
            'Provider returned an unexpected embedding response.',
          );
        }
        const body = parsed.body as EmbeddingResponse;
        const rows = body?.data;
        if (!Array.isArray(rows) || rows.length !== input.texts.length) {
          logProviderBody('provider_body_unexpected', call, body);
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
        if (isAbortError(error)) {
          throw new ProviderStageError('provider_timeout', 'Provider did not respond in time.');
        }
        throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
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
  /** Hard cap on the whole stream. */
  timeoutMs: number;
  /** Abort when no chunk arrives for this long; 0 disables the idle guard. */
  idleTimeoutMs?: number;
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
  // Three independent reasons to stop: the caller cancelled, the total budget
  // elapsed, or the provider went quiet. The idle guard is re-armed on every
  // chunk, so a long answer is not cut off while it is still arriving.
  const call = { operation: 'ask', model: input.model };
  const idle = new AbortController();
  const budget = AbortSignal.timeout(Math.max(1, Math.round(input.timeoutMs)));
  const signal = input.signal
    ? AbortSignal.any([input.signal, budget, idle.signal])
    : AbortSignal.any([budget, idle.signal]);
  const idleMs = input.idleTimeoutMs ?? 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const armIdle = () => {
    if (idleMs <= 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => idle.abort(), idleMs);
  };
  armIdle();
  try {
    const response = await providerFetch(call, `${input.baseUrl.replace(/\/$/, '')}/chat/completions`, {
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
      signal,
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
            if (typeof delta === 'string' && delta !== '') {
              // Only real content counts as progress: keep-alive comments alone
              // must not keep a stalled answer alive forever.
              armIdle();
              onDelta(delta);
            }
          }
        }
        newline = buffer.indexOf('\n');
      }
    }
    await reader.cancel().catch(() => undefined);
  } catch (error) {
    if (error instanceof ProviderStageError) throw error;
    if (isAbortError(error)) {
      throw new ProviderStageError(
        'provider_timeout',
        idle.signal.aborted ? 'Provider stopped streaming.' : 'Provider did not respond in time.',
      );
    }
    throw new ProviderStageError(
          'provider_unreachable',
          'Provider could not be reached.',
          networkErrorDetail(error),
        );
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
  }
}
