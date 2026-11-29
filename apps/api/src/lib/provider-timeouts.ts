import { envSchema } from '../env.js';

/**
 * Provider call budgets, read once from the environment. They live outside the
 * adapters so the worker (which has no AppDeps) and the API agree on the same
 * values, and so a deployment can lengthen a long-meeting summary without a
 * code change.
 */
export interface ProviderTimeouts {
  /** One summary/chat-completions call (note, mind map, image summary). */
  summaryMs: number;
  /** One transcription call, audio upload included. */
  transcriptionMs: number;
  /** Hard cap on one streamed answer. */
  askMs: number;
  /** Abort a streamed answer when no chunk arrives for this long. */
  askIdleMs: number;
  /** One embedding batch during workspace indexing. */
  embeddingMs: number;
}

const timeoutSchema = envSchema.pick({
  VN_SUMMARY_TIMEOUT_MS: true,
  VN_TRANSCRIPTION_TIMEOUT_MS: true,
  VN_ASK_TIMEOUT_MS: true,
  VN_ASK_IDLE_TIMEOUT_MS: true,
  VN_EMBEDDING_TIMEOUT_MS: true,
});

let cached: ProviderTimeouts | null = null;

export function providerTimeouts(): ProviderTimeouts {
  if (cached) return cached;
  const env = timeoutSchema.parse(process.env);
  cached = {
    summaryMs: env.VN_SUMMARY_TIMEOUT_MS,
    transcriptionMs: env.VN_TRANSCRIPTION_TIMEOUT_MS,
    askMs: env.VN_ASK_TIMEOUT_MS,
    askIdleMs: env.VN_ASK_IDLE_TIMEOUT_MS,
    embeddingMs: env.VN_EMBEDDING_TIMEOUT_MS,
  };
  return cached;
}
