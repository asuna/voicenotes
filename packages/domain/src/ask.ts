import { z } from 'zod';

/**
 * Ask AI is grounded retrieval over content the asker can already read: one
 * transcript (session ask) or the whole workspace (workspace ask). Answers are
 * generated from numbered sources, never from the model's own memory.
 */
export const ASK_RETRIEVAL_MODES = ['keyword', 'vector'] as const;
export type AskRetrievalMode = (typeof ASK_RETRIEVAL_MODES)[number];
export const AskRetrievalModeSchema = z.enum(ASK_RETRIEVAL_MODES);

export const AskHistoryMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
});
export type AskHistoryMessage = z.infer<typeof AskHistoryMessageSchema>;

export const AskQuestionSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z.array(AskHistoryMessageSchema).max(12).optional(),
});
export type AskQuestion = z.infer<typeof AskQuestionSchema>;

/** One cited passage the answer may refer to by its 1-based `index`. */
export interface AskSource {
  index: number;
  kind: 'transcript' | 'note';
  voiceSessionId: string;
  sessionTitle: string;
  /** Transcript window bounds; absent for note passages. */
  startMs?: number;
  endMs?: number;
  excerpt: string;
}

/** Server-sent events for one ask round. */
export type AskStreamEvent =
  | { type: 'status'; phase: 'retrieving' | 'indexing' }
  | { type: 'sources'; mode: AskRetrievalMode; sources: AskSource[] }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; code: string; message: string };

export const ASK_ERROR_CODES = [
  'provider_not_configured',
  'provider_auth_failed',
  'provider_rate_limited',
  'provider_timeout',
  'provider_unreachable',
  'provider_malformed_response',
  'provider_invalid_request',
  'vector_unavailable',
  'no_content',
  'internal_error',
] as const;
export type AskErrorCode = (typeof ASK_ERROR_CODES)[number];

/** Embedding capability: texts in, one vector per text out. */
export interface EmbeddingInput {
  model: string;
  baseUrl: string;
  credential: string;
  texts: string[];
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface EmbeddingAdapter {
  provider: string;
  embed(input: EmbeddingInput): Promise<number[][]>;
}
