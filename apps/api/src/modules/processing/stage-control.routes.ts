import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode, type StageKind } from '@voicenotes/domain';
import { voiceSessions } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { cancelStage, retryStage } from './processing.service.js';

const StageParamsSchema = z.object({
  id: z.string().uuid(),
  stage: z.enum(['transcription', 'summary']),
});

/** User- and admin-facing stage controls: retry failed stages, cancel work. */
export function registerStageControlRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post(
    '/api/sessions/:id/stages/:stage/retry',
    { preHandler: app.requireAuth },
    async (request) => {
      const parsed = parseBody(request.params, StageParamsSchema);
      const voiceSessionId = await assertOwnedSession(deps, parsed.id, request.workspaceContext!.workspaceId);
      if (parsed.stage !== 'transcription') {
        throw new AppError(ErrorCode.ValidationError, 'Unknown stage for retry.');
      }
      return retryStage(deps, voiceSessionId, request.workspaceContext!.workspaceId, parsed.stage as StageKind);
    },
  );

  app.post(
    '/api/sessions/:id/stages/:stage/cancel',
    { preHandler: app.requireAuth },
    async (request) => {
      const parsed = parseBody(request.params, StageParamsSchema);
      const voiceSessionId = await assertOwnedSession(deps, parsed.id, request.workspaceContext!.workspaceId);
      if (parsed.stage !== 'transcription') {
        throw new AppError(ErrorCode.ValidationError, 'Unknown stage for cancel.');
      }
      return cancelStage(deps, voiceSessionId, request.workspaceContext!.workspaceId, parsed.stage as StageKind);
    },
  );
}

async function assertOwnedSession(
  deps: AppDeps,
  sessionId: string,
  workspaceId: string,
): Promise<string> {
  // Ownership check matches id AND workspace (never ID alone).
  const rows = await deps.db
    .select({ id: voiceSessions.id })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, sessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  if (!rows[0]) {
    throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
  }
  return sessionId;
}
