import { eq } from 'drizzle-orm';
import type { AskHistoryMessage, AskRetrievalMode, AskSource } from '@voicenotes/domain';
import { workspaceSettings, type Db } from '@voicenotes/db';
import type { AppDeps } from '../../app-deps.js';
import { DEFAULT_BASE_URLS } from '../providers/adapters.js';
import { resolveProviderConfig } from '../providers/provider.service.js';
import { ProviderStageError } from '../processing/transcription-adapters.js';
import { AskError, buildKeywordWorkspaceContext, buildSessionAskContext } from './ask-context.js';
import { buildVectorWorkspaceContext } from './ask-index.js';
import { getEmbeddingAdapter, streamChatAnswer } from './ask-adapters.js';
import { providerTimeouts } from '../../lib/provider-timeouts.js';

export interface AskProvider {
  provider: string;
  model: string;
  baseUrl: string;
  credential: string;
}

export interface AskSettings {
  retrievalMode: AskRetrievalMode;
}

export function parseRetrievalMode(value: string | null | undefined): AskRetrievalMode {
  return value === 'vector' ? 'vector' : 'keyword';
}

export async function getAskSettings(db: Db, workspaceId: string): Promise<AskSettings> {
  const rows = await db
    .select({ retrievalMode: workspaceSettings.askRetrievalMode })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  return { retrievalMode: parseRetrievalMode(rows[0]?.retrievalMode) };
}

export async function saveAskSettings(
  db: Db,
  workspaceId: string,
  retrievalMode: AskRetrievalMode,
): Promise<AskSettings> {
  await db
    .insert(workspaceSettings)
    .values({ workspaceId, askRetrievalMode: retrievalMode, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: workspaceSettings.workspaceId,
      set: { askRetrievalMode: retrievalMode, updatedAt: new Date() },
    });
  return { retrievalMode };
}

async function resolveAskProvider(
  deps: AppDeps,
  workspaceId: string,
  capability: 'summary' | 'embedding',
): Promise<AskProvider> {
  const resolved = await resolveProviderConfig(deps.db, deps.cipher, workspaceId, capability);
  if (!resolved) {
    throw new AskError(
      'provider_not_configured',
      capability === 'summary'
        ? 'No summary provider is configured, so Ask AI cannot generate an answer.'
        : 'No embedding provider is configured, so vector retrieval cannot run.',
    );
  }
  return {
    provider: resolved.meta.provider,
    model: resolved.meta.model,
    baseUrl: resolved.meta.baseUrl ?? DEFAULT_BASE_URLS[resolved.meta.provider] ?? '',
    credential: resolved.credential ?? '',
  };
}

export async function resolveAnswerProvider(deps: AppDeps, workspaceId: string): Promise<AskProvider> {
  return resolveAskProvider(deps, workspaceId, 'summary');
}

export interface AskResult {
  mode: AskRetrievalMode;
  sources: AskSource[];
  context: string;
}

/**
 * Builds the grounded source set for one question. Session ask always reads
 * that transcript; workspace ask follows the workspace's retrieval mode
 * (keyword by default, vector when configured).
 */
export async function buildAskContext(params: {
  deps: AppDeps;
  workspaceId: string;
  sessionId: string | null;
  question: string;
  onIndexing?: () => void;
}): Promise<AskResult> {
  const { deps, workspaceId, sessionId, question } = params;
  if (sessionId) {
    const built = await buildSessionAskContext(deps.db, sessionId, question);
    return { mode: 'keyword', ...built };
  }

  const settings = await getAskSettings(deps.db, workspaceId);
  if (settings.retrievalMode === 'vector') {
    const embedding = await resolveAskProvider(deps, workspaceId, 'embedding');
    const adapter = getEmbeddingAdapter(embedding.provider);
    if (!adapter) {
      throw new AskError('provider_not_configured', 'The embedding provider has no adapter.');
    }
    const embed = (texts: string[]) =>
      adapter.embed({
        model: embedding.model,
        baseUrl: embedding.baseUrl,
        credential: embedding.credential,
        texts,
        timeoutMs: providerTimeouts().embeddingMs,
      });
    const built = await buildVectorWorkspaceContext({
      db: deps.db,
      workspaceId,
      question,
      embed,
      fingerprintKey: `${embedding.provider}:${embedding.model}`,
      ...(params.onIndexing ? { onIndexing: params.onIndexing } : {}),
    });
    return { mode: 'vector', ...built };
  }

  const built = await buildKeywordWorkspaceContext(deps.db, workspaceId, question);
  return { mode: 'keyword', ...built };
}

const SESSION_SYSTEM_PROMPT =
  'You answer questions about ONE voice session (a meeting or recording) using ONLY the numbered sources provided.' +
  ' Cite every factual claim with its source number in square brackets, e.g. [1] or [2][3].' +
  ' If the sources do not contain the answer, say you could not find it in this session and do not guess.' +
  ' Answer in the same language as the user\'s question. Be concise: short paragraphs or bullets.' +
  ' Light Markdown is welcome (bullets, **bold** key terms, short tables); do not add a top-level heading.';

const WORKSPACE_SYSTEM_PROMPT =
  'You answer questions across a whole workspace\'s voice-session transcripts and notes using ONLY the numbered sources provided.' +
  ' Each source names its session; cite every factual claim with its source number in square brackets, e.g. [1].' +
  ' When several sessions disagree or cover different periods, say which session each statement comes from.' +
  ' If the sources do not contain the answer, say you could not find it in this workspace and do not guess.' +
  ' Answer in the same language as the user\'s question. Be concise: short paragraphs or bullets.' +
  ' Light Markdown is welcome (bullets, **bold** key terms, short tables); do not add a top-level heading.';

export function buildAskMessages(params: {
  scope: 'session' | 'workspace';
  context: string;
  question: string;
  history: AskHistoryMessage[];
}): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const system = params.scope === 'session' ? SESSION_SYSTEM_PROMPT : WORKSPACE_SYSTEM_PROMPT;
  return [
    { role: 'system', content: `${system}\n\nSources:\n${params.context}` },
    ...params.history.map((message) => ({ role: message.role, content: message.content })),
    { role: 'user', content: params.question },
  ];
}

export async function streamAnswer(params: {
  provider: AskProvider;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<void> {
  await streamChatAnswer(
    {
      model: params.provider.model,
      baseUrl: params.provider.baseUrl,
      credential: params.provider.credential,
      messages: params.messages,
      timeoutMs: providerTimeouts().askMs,
      idleTimeoutMs: providerTimeouts().askIdleMs,
      signal: params.signal,
    },
    params.onDelta,
  );
}

export function askErrorCode(error: unknown): { code: string; message: string } {
  if (error instanceof AskError) return { code: error.code, message: error.message };
  if (error instanceof ProviderStageError) {
    return { code: error.stageErrorCode, message: error.message };
  }
  return { code: 'internal_error', message: 'Ask AI failed unexpectedly.' };
}
