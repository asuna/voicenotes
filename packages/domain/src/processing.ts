import { z } from 'zod';

/**
 * Processing stages are the persisted source of truth for the async pipeline.
 * Queue state only carries work hints; recovery reads these tables.
 */
export const STAGE_KINDS = ['transcription', 'summary'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export const STAGE_STATUSES = [
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export const ATTEMPT_STATUSES = ['running', 'succeeded', 'failed', 'superseded'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

/** Non-sensitive snapshot of what an attempt used (never credentials). */
export interface ProviderSnapshot {
  provider: string;
  model: string;
  baseUrl: string | null;
}

/** Normalized transcription result — provider payloads never cross this seam. */
export interface TranscriptionSegment {
  startMs: number;
  endMs: number;
  text: string;
  speakerLabel: string | null;
}

export interface TranscriptionResult {
  language: string;
  segments: TranscriptionSegment[];
}

export const TranscriptionResultSchema = z.object({
  language: z.string().min(1).max(30),
  segments: z
    .array(
      z.object({
        startMs: z.number().int().min(0),
        endMs: z.number().int().min(0),
        text: z.string().min(1).max(10_000),
        speakerLabel: z.string().min(1).max(80).nullable(),
      }),
    )
    .max(50_000),
});

/** TranscriptionProvider capability: audio bytes in, normalized result out. */
export interface TranscribeInput {
  audioPath: string;
  model: string;
  baseUrl: string;
  credential: string;
  language: string | null;
  /** Workspace hotword list (newline-separated) biased via provider prompt. */
  hotwords?: string;
  options: Record<string, string | number | boolean>;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface TranscriptionAdapter {
  provider: string;
  transcribe(input: TranscribeInput): Promise<TranscriptionResult>;
}

/** Safe stage error codes (stable, user-displayable). */
export const STAGE_ERROR_CODES = [
  'provider_not_configured',
  'provider_auth_failed',
  'provider_rate_limited',
  'provider_timeout',
  'provider_unreachable',
  'provider_malformed_response',
  'provider_no_speech',
  'provider_invalid_request',
  'stage_cancelled',
  'internal_error',
] as const;
export type StageErrorCode = (typeof STAGE_ERROR_CODES)[number];

/**
 * User-visible voice session status derived from the two stages — never stored
 * redundantly in the sessions table.
 */
export function deriveSessionStatusV2(stages: {
  transcription: { status: StageStatus } | null;
  summary: { status: StageStatus } | null;
}): string {
  const { transcription, summary } = stages;
  if (transcription) {
    switch (transcription.status) {
      case 'pending':
        return 'queued_transcription';
      case 'running':
        return 'transcribing';
      case 'failed':
        return 'transcription_failed';
      case 'cancelled':
        return 'cancelled';
      case 'succeeded':
        break;
    }
  }
  if (summary) {
    switch (summary.status) {
      case 'running':
        return 'generating_note';
      case 'failed':
        return 'note_failed';
      case 'succeeded':
        return 'completed';
      case 'cancelled':
        return 'cancelled';
      case 'pending':
        break;
    }
  }
  if (transcription?.status === 'succeeded') {
    return summary === null ? 'completed' : 'queued_note';
  }
  return 'uploaded';
}
