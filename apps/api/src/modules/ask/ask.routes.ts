import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  AppError,
  AskQuestionSchema,
  AskRetrievalModeSchema,
  ErrorCode,
  type AskStreamEvent,
} from '@voicenotes/domain';
import { voiceSessions } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import { recordAudit } from '../../lib/audit.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import type { AppDeps } from '../../app-deps.js';
import { dropWorkspaceIndex } from './ask-index.js';
import {
  askErrorCode,
  buildAskContext,
  buildAskMessages,
  getAskSettings,
  parseRetrievalMode,
  resolveAnswerProvider,
  saveAskSettings,
  streamAnswer,
} from './ask.service.js';

const AskSettingsSchema = z.object({ retrievalMode: AskRetrievalModeSchema });

/** Maps pre-stream failures onto the JSON error contract the client expects. */
function askHttpError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const { code, message } = askErrorCode(error);
  if (code === 'provider_not_configured') {
    return new AppError(ErrorCode.ProviderNotConfigured, message, { reason: code });
  }
  if (code === 'internal_error') {
    return new AppError(ErrorCode.InternalError, message);
  }
  return new AppError(ErrorCode.Conflict, message, { reason: code });
}

interface SseWriter {
  send: (event: AskStreamEvent) => void;
  close: () => void;
  signal: AbortSignal;
  closed: () => boolean;
}

/**
 * Takes over the raw response and speaks server-sent events. `reply.hijack()`
 * hands the socket to us, so every failure after this point (retrieval,
 * provider streaming) is reported as an SSE `error` event instead of an HTTP
 * status the browser could no longer see.
 */
function openSse(reply: FastifyReply): SseWriter {
  const controller = new AbortController();
  let isClosed = false;
  reply.hijack();
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  reply.raw.flushHeaders?.();
  reply.raw.on('close', () => {
    isClosed = true;
    controller.abort();
  });
  return {
    signal: controller.signal,
    closed: () => isClosed,
    send: (event: AskStreamEvent) => {
      if (isClosed) return;
      reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    },
    close: () => {
      if (!isClosed) reply.raw.end();
    },
  };
}

async function runAsk(params: {
  deps: AppDeps;
  reply: FastifyReply;
  workspaceId: string;
  sessionId: string | null;
  question: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  scope: 'session' | 'workspace';
}): Promise<void> {
  const sse = openSse(params.reply);
  try {
    const provider = await resolveAnswerProvider(params.deps, params.workspaceId);
    sse.send({ type: 'status', phase: 'retrieving' });
    const result = await buildAskContext({
      deps: params.deps,
      workspaceId: params.workspaceId,
      sessionId: params.sessionId,
      question: params.question,
      onIndexing: () => sse.send({ type: 'status', phase: 'indexing' }),
    });
    if (sse.closed()) return;
    sse.send({ type: 'sources', mode: result.mode, sources: result.sources });
    await streamAnswer({
      provider,
      messages: buildAskMessages({
        scope: params.scope,
        context: result.context,
        question: params.question,
        history: params.history,
      }),
      signal: sse.signal,
      onDelta: (text) => sse.send({ type: 'delta', text }),
    });
    if (!sse.closed()) {
      sse.send({ type: 'done' });
      sse.close();
    }
  } catch (error) {
    const { code, message } = askErrorCode(error);
    sse.send({ type: 'error', code, message });
    sse.close();
  }
}

/** Ask AI: grounded questions over one transcript or the whole workspace. */
export function registerAskRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  app.post('/api/sessions/:id/ask', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const body = parseBody(request.body, AskQuestionSchema);
    const owned = await db
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(
        and(
          eq(voiceSessions.id, id),
          eq(voiceSessions.workspaceId, workspaceId),
          isNull(voiceSessions.deletedAt),
        ),
      )
      .limit(1);
    if (!owned[0]) {
      throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
    }
    await enforceRateLimit(
      deps.redis,
      RATE_LIMITS.askQuestion,
      `${request.currentUser!.id}:${workspaceId}`,
    );
    // Resolve configuration before taking over the socket so a missing provider
    // is a real HTTP error the client can branch on.
    try {
      await resolveAnswerProvider(deps, workspaceId);
    } catch (error) {
      throw askHttpError(error);
    }
    await runAsk({
      deps,
      reply,
      workspaceId,
      sessionId: id,
      question: body.question,
      history: body.history ?? [],
      scope: 'session',
    });
  });

  app.post('/api/ask', { preHandler: app.requireAuth }, async (request, reply) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const body = parseBody(request.body, AskQuestionSchema);
    await enforceRateLimit(
      deps.redis,
      RATE_LIMITS.askQuestion,
      `${request.currentUser!.id}:${workspaceId}`,
    );
    try {
      await resolveAnswerProvider(deps, workspaceId);
    } catch (error) {
      throw askHttpError(error);
    }
    await runAsk({
      deps,
      reply,
      workspaceId,
      sessionId: null,
      question: body.question,
      history: body.history ?? [],
      scope: 'workspace',
    });
  });

  app.get('/api/workspace/ask-settings', { preHandler: app.requireAuth }, async (request) => {
    return getAskSettings(db, request.workspaceContext!.workspaceId);
  });

  app.put('/api/workspace/ask-settings', { preHandler: app.requireAuth }, async (request) => {
    const ctx = request.workspaceContext!;
    if (ctx.role !== 'owner' && ctx.role !== 'admin') {
      throw new AppError(ErrorCode.Forbidden, 'Workspace admin or owner required.');
    }
    const input = parseBody(request.body, AskSettingsSchema);
    const saved = await saveAskSettings(db, ctx.workspaceId, input.retrievalMode);
    await recordAudit(db, {
      workspaceId: ctx.workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'workspace.ask_settings',
      resourceKind: 'workspace',
      resourceId: ctx.workspaceId,
      summary: `retrieval:${parseRetrievalMode(saved.retrievalMode)}`,
    });
    return saved;
  });

  app.post('/api/workspace/ask-reindex', { preHandler: app.requireAuth }, async (request) => {
    const ctx = request.workspaceContext!;
    if (ctx.role !== 'owner' && ctx.role !== 'admin') {
      throw new AppError(ErrorCode.Forbidden, 'Workspace admin or owner required.');
    }
    try {
      const deleted = await dropWorkspaceIndex(db, ctx.workspaceId);
      await recordAudit(db, {
        workspaceId: ctx.workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'workspace.ask_reindex',
        resourceKind: 'workspace',
        resourceId: ctx.workspaceId,
        summary: `chunks:${deleted}`,
      });
      return { deleted };
    } catch (error) {
      throw askHttpError(error);
    }
  });
}
