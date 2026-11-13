import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import { voiceSessions } from '@voicenotes/db';
import { generateMindMapManually } from '../processing/processing.service.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

const IdParamsSchema = z.object({ id: z.string().uuid() });

function parseIdParams(params: unknown): { id: string } {
  const result = IdParamsSchema.safeParse(params);
  if (!result.success) {
    throw new AppError(ErrorCode.NotFound, 'Not found.');
  }
  return result.data;
}

export function registerMindMapRoutes(app: FastifyInstance, deps: AppDeps): void {
  // Manual trigger: outline only, generated from the current transcript.
  // Synchronous on purpose — the UI shows a pending state on the button.
  app.post(
    '/api/sessions/:id/mindmap/generate',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id } = parseIdParams(request.params);
      const workspaceId = request.workspaceContext!.workspaceId;
      const sessionRows = await deps.db
        .select({ id: voiceSessions.id })
        .from(voiceSessions)
        .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId)))
        .limit(1);
      if (!sessionRows[0]) {
        throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
      }
      await generateMindMapManually(deps, id, workspaceId);
      await recordAudit(deps.db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'voice_session.mind_map_generate',
        resourceKind: 'voice_session',
        resourceId: id,
      });
      return { ok: true };
    },
  );
}
