import { envSchema } from '../env.js';

/**
 * Provider resilience policy, read once from the environment so the worker
 * behaves the same in the API process and the dedicated worker. It governs two
 * switches: an automatic retry of the primary provider, and the hand-over to
 * the configured fallback provider.
 */
export interface ProviderFallbackPolicy {
  /** Attempts a fresh run spends on the primary before the fallback starts. */
  fallbackAfter: number;
  /** Pause between automatic retries of the same provider. */
  retryDelayMs: number;
}

const policySchema = envSchema.pick({
  VN_TRANSCRIPTION_FALLBACK_AFTER: true,
  VN_TRANSCRIPTION_RETRY_DELAY_MS: true,
  VN_SUMMARY_FALLBACK_AFTER: true,
  VN_SUMMARY_RETRY_DELAY_MS: true,
});

let cached: {
  transcription: ProviderFallbackPolicy;
  summary: ProviderFallbackPolicy;
} | null = null;

function fallbackPolicies() {
  if (cached) return cached;
  const env = policySchema.parse(process.env);
  cached = {
    transcription: {
      fallbackAfter: env.VN_TRANSCRIPTION_FALLBACK_AFTER,
      retryDelayMs: env.VN_TRANSCRIPTION_RETRY_DELAY_MS,
    },
    summary: {
      fallbackAfter: env.VN_SUMMARY_FALLBACK_AFTER,
      retryDelayMs: env.VN_SUMMARY_RETRY_DELAY_MS,
    },
  };
  return cached;
}

export function transcriptionFallbackPolicy(): ProviderFallbackPolicy {
  return fallbackPolicies().transcription;
}

export function summaryFallbackPolicy(): ProviderFallbackPolicy {
  return fallbackPolicies().summary;
}

/**
 * Failures a retry cannot fix: the credential, the request shape or the audio
 * itself is the problem, so repeating the same call only burns time. The
 * fallback provider is tried instead, because another engine may still read
 * the media (a silent or rejected phrase is provider-specific).
 */
const UNRETRYABLE_PROVIDER_ERRORS = new Set([
  'provider_auth_failed',
  'provider_invalid_request',
  'provider_not_configured',
  'provider_no_speech',
]);

/**
 * Failures that are not the provider's fault at all — a missing recording, a
 * cancelled stage, an internal write error. Retrying or switching providers
 * would not help, so the stage fails with the original error.
 */
const NON_PROVIDER_ERRORS = new Set(['internal_error', 'stage_cancelled']);

export function isRetryableProviderError(code: string): boolean {
  return !UNRETRYABLE_PROVIDER_ERRORS.has(code) && !NON_PROVIDER_ERRORS.has(code);
}

/** Whether the error is a provider failure worth handing to the fallback. */
export function isProviderFailure(code: string): boolean {
  return !NON_PROVIDER_ERRORS.has(code);
}
