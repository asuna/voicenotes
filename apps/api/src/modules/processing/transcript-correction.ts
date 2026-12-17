import type { Db } from '@voicenotes/db';
import type {
  ProviderRole,
  TranscriptionResult,
  TranscriptionSegment,
} from '@voicenotes/domain';
import type { CredentialCipher } from '../../lib/credential-crypto.js';
import { providerTimeouts } from '../../lib/provider-timeouts.js';
import {
  isAbortError,
  networkErrorDetail,
  providerFetch,
  providerSignal,
  readProviderJson,
  type ProviderJson,
} from '../../lib/provider-call.js';
import { ProviderStageError } from './transcription-adapters.js';

const CORRECTION_SYSTEM_PROMPT =
  'You proofread speech-recognition transcripts against a workspace terminology list. ' +
  'Correct obvious recognition mistakes only when the audio context clearly points to a workspace term, ' +
  'including names, product names, jargon and easily misheard spellings. ' +
  'Preserve the original language, meaning, tone, punctuation and segment boundaries; never translate, summarize, ' +
  'merge, split, add or remove content, and never "fix" wording that is already plausible. ' +
  'Return strict JSON: {"corrections": [{"index": number, "text": string}]} containing only segments you changed. ' +
  'If nothing needs correction return {"corrections": []}.';

const MAX_BATCH_SEGMENTS = 80;
const MAX_BATCH_CHARS = 12_000;

interface CorrectionProvider {
  provider: string;
  model: string;
  baseUrl: string;
  credential: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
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

function defaultBaseUrl(provider: string): string {
  return provider === 'openai' ? 'https://api.openai.com/v1' : '';
}

interface CorrectionBatchEntry {
  index: number;
  text: string;
}

function batches(segments: TranscriptionSegment[]): CorrectionBatchEntry[][] {
  const result: CorrectionBatchEntry[][] = [];
  let current: CorrectionBatchEntry[] = [];
  let chars = 0;
  for (const [index, segment] of segments.entries()) {
    const text = segment.text.trim();
    if (current.length > 0 && (current.length >= MAX_BATCH_SEGMENTS || chars + text.length > MAX_BATCH_CHARS)) {
      result.push(current);
      current = [];
      chars = 0;
    }
    current.push({ index, text });
    chars += text.length;
  }
  if (current.length > 0) result.push(current);
  return result;
}

function readCorrections(content: string, segmentCount: number): Array<{ index: number; text: string }> {
  let parsed: unknown;
  try {
    const stripped = content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    parsed = JSON.parse(stripped);
  } catch {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned a correction response this integration cannot read.',
    );
  }
  const payload = parsed as { corrections?: unknown; segments?: unknown };
  const raw = Array.isArray(payload.corrections)
    ? payload.corrections
    : Array.isArray(payload.segments)
      ? payload.segments
      : null;
  if (!raw) {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned a correction response without a corrections list.',
    );
  }
  const corrections: Array<{ index: number; text: string }> = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const index = (entry as { index?: unknown }).index;
    const text = (entry as { text?: unknown }).text;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= segmentCount) continue;
    if (typeof text !== 'string') continue;
    const trimmed = text.trim().slice(0, 10_000);
    if (!trimmed) continue;
    corrections.push({ index, text: trimmed });
  }
  return corrections;
}

async function callCorrectionProvider(
  provider: CorrectionProvider,
  workspaceTerms: string,
  batch: CorrectionBatchEntry[],
): Promise<Array<{ index: number; text: string }>> {
  const baseUrl = provider.baseUrl.replace(/\/$/, '');
  const url = `${baseUrl}/chat/completions`;
  const call = {
    operation: 'transcript_correction',
    provider: provider.provider,
    model: provider.model,
  };
  const signal = providerSignal(provider.timeoutMs, provider.signal);
  let response: Response;
  try {
    response = await providerFetch(call, url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${provider.credential}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: CORRECTION_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              workspace_terms: workspaceTerms
                .split('\n')
                .map((term) => term.trim())
                .filter(Boolean),
              segments: batch,
            }),
          },
        ],
      }),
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
  const content = (parsed.body as ChatCompletionResponse).choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new ProviderStageError(
      'provider_malformed_response',
      'Provider returned an unexpected correction response shape.',
    );
  }
  return readCorrections(content, batch.length === 0 ? 0 : Math.max(...batch.map((entry) => entry.index)) + 1);
}

async function correctWithProvider(
  provider: CorrectionProvider,
  segments: TranscriptionSegment[],
  workspaceTerms: string,
): Promise<TranscriptionSegment[]> {
  const corrected = segments.map((segment) => ({ ...segment }));
  for (const batch of batches(segments)) {
    const entries = await callCorrectionProvider(provider, workspaceTerms, batch);
    for (const entry of entries) {
      const target = corrected[entry.index];
      if (target) target.text = entry.text;
    }
  }
  return corrected;
}

/**
 * Optional transcript proofreading pass after transcription. Uses the summary
 * capability's LLM (primary, then fallback) with the current workspace terms.
 * Callers treat failures as best-effort and keep the raw transcript.
 */
export async function correctTranscriptWithLlm(
  deps: { db: Db; cipher: CredentialCipher },
  workspaceId: string,
  result: TranscriptionResult,
  workspaceTerms: string,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  if (!workspaceTerms.trim() || result.segments.length === 0) return result;
  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const roles: ProviderRole[] = ['primary', 'fallback'];
  let lastError: unknown;
  for (const role of roles) {
    const resolved = await resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'summary', role);
    if (!resolved) continue;
    if (resolved.meta.provider !== 'openai' && resolved.meta.provider !== 'openai-compatible') continue;
    const baseUrl = resolved.meta.baseUrl ?? defaultBaseUrl(resolved.meta.provider);
    if (!baseUrl) continue;
    try {
      const segments = await correctWithProvider(
        {
          provider: resolved.meta.provider,
          model: resolved.meta.model,
          baseUrl,
          credential: resolved.credential ?? '',
          timeoutMs: providerTimeouts().summaryMs,
          signal,
        },
        result.segments,
        workspaceTerms,
      );
      return { ...result, segments };
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return result;
}
