import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import {
  processingAttempts,
  processingStages,
  recordings,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { checkMediaRootWritable } from '../../lib/media-root.js';
import type { AppDeps } from '../../app-deps.js';
import { retryStage } from '../processing/processing.service.js';

/**
 * Operations surface for the System Administrator. Everything here reports
 * IDs, counts, and safe summaries — never note/transcript/recording content.
 */
export function registerOpsRoutes(app: FastifyInstance, deps: AppDeps): void {
  const requireAdmin = async (request: FastifyRequest): Promise<void> => {
    if (!request.currentUser?.isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'System administration access required.');
    }
  };

  // Health summary (same checks as /health/ready, admin-scoped detail).
  app.get('/api/ops/health', { preHandler: [app.requireAuth, requireAdmin] }, async (_request, reply) => {
    const checks = { database: false, redis: false, mediaStore: false };
    try {
      await deps.db.execute(sql`select 1`);
      checks.database = true;
    } catch {
      checks.database = false;
    }
    try {
      checks.redis = (await deps.redis.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }
    checks.mediaStore = await checkMediaRootWritable(deps.env.MEDIA_ROOT);
    const disk = await deps.db
      .select({
        recordings: sql<number>`count(*)::int`,
        bytes: sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::bigint`,
      })
      .from(recordings);
    return reply.code(checks.database && checks.redis && checks.mediaStore ? 200 : 503).send({
      status: checks.database && checks.redis && checks.mediaStore ? 'ok' : 'degraded',
      checks,
      media: { recordings: disk[0]?.recordings ?? 0, totalBytes: Number(disk[0]?.bytes ?? 0) },
    });
  });

  // Queue depth + failed attempts (safe summaries only).
  app.get('/api/ops/processing', { preHandler: [app.requireAuth, requireAdmin] }, async () => {
    const queueDepth = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingStages)
      .where(eq(processingStages.status, 'pending'));
    const running = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingStages)
      .where(eq(processingStages.status, 'running'));

    const failed = await deps.db
      .select({
        stageId: processingStages.id,
        voiceSessionId: processingStages.voiceSessionId,
        stage: processingStages.stage,
        attempts: processingStages.attemptsCount,
        lastErrorCode: processingStages.lastErrorCode,
        lastErrorSummary: processingStages.lastErrorSummary,
        provider: sql<string>`coalesce(${processingStages.providerSnapshot} ->> 'provider', 'unknown')`,
        model: sql<string>`coalesce(${processingStages.providerSnapshot} ->> 'model', 'unknown')`,
        updatedAt: processingStages.updatedAt,
      })
      .from(processingStages)
      .where(eq(processingStages.status, 'failed'))
      .orderBy(desc(processingStages.updatedAt))
      .limit(50);

    return {
      queueDepth: queueDepth[0]?.count ?? 0,
      running: running[0]?.count ?? 0,
      failed: failed.map((row) => ({
        stageId: row.stageId,
        voiceSessionId: row.voiceSessionId,
        stage: row.stage,
        attempts: row.attempts,
        lastErrorCode: row.lastErrorCode,
        lastErrorSummary: row.lastErrorSummary,
        provider: row.provider,
        model: row.model,
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  });

  // Controlled retry straight from the ops view.
  app.post(
    '/api/ops/processing/:stageId/retry',
    { preHandler: [app.requireAuth, requireAdmin] },
    async (request, reply) => {
      const { stageId } = request.params as { stageId: string };
      const stageRows = await deps.db
        .select({
          voiceSessionId: processingStages.voiceSessionId,
          workspaceId: processingStages.workspaceId,
          stage: processingStages.stage,
          status: processingStages.status,
        })
        .from(processingStages)
        .where(eq(processingStages.id, stageId))
        .limit(1);
      const stage = stageRows[0];
      if (!stage) throw new AppError(ErrorCode.NotFound, 'Stage not found.');
      if (stage.status !== 'failed') {
        throw new AppError(ErrorCode.Conflict, 'Only failed stages can be retried.');
      }
      const result = await retryStage(deps, stage.voiceSessionId, stage.workspaceId, stage.stage);
      return reply.code(200).send(result);
    },
  );

  // Usage aggregates per workspace (counts + audio seconds; no content).
  app.get('/api/ops/usage', { preHandler: [app.requireAuth, requireAdmin] }, async () => {
    const sessions = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(voiceSessions);
    const attempts = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(processingAttempts);
    const audio = await deps.db
      .select({
        seconds: sql<number>`coalesce(sum(${recordings.durationMs}), 0)::bigint / 1000`,
      })
      .from(recordings);
    return {
      voiceSessions: sessions[0]?.count ?? 0,
      processingAttempts: attempts[0]?.count ?? 0,
      audioSeconds: Number(audio[0]?.seconds ?? 0),
    };
  });
}

