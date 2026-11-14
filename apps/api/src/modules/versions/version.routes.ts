import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';
import {
  ARTIFACT_KINDS,
  getVersion,
  isArtifactKind,
  listVersions,
  restoreVersion,
} from './version.service.js';

/**
 * Read and restore the snapshot history of a session's transcript, note and
 * mind map. Snapshots are written by the services that own each artifact —
 * see `captureVersion` call sites in transcript/note/processing routes.
 */
export function registerVersionRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/sessions/:id/versions', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const kind = (request.query as { kind?: string }).kind;
    if (!isArtifactKind(kind)) {
      return reply.code(400).send({
        error: {
          code: ErrorCode.ValidationError,
          message: `Choose a kind: ${ARTIFACT_KINDS.join(', ')}.`,
        },
      });
    }
    const versions = await listVersions(deps.db, { sessionId: id, workspaceId, kind });
    return { kind, versions };
  });

  app.get(
    '/api/sessions/:id/versions/:versionId',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id, versionId } = request.params as { id: string; versionId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const version = await getVersion(deps.db, { sessionId: id, workspaceId, versionId });
      return version;
    },
  );

  app.post(
    '/api/sessions/:id/versions/:versionId/restore',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id, versionId } = request.params as { id: string; versionId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const result = await restoreVersion(deps, {
        sessionId: id,
        workspaceId,
        versionId,
        actorUserId: request.currentUser!.id,
      });
      await recordAudit(deps.db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'version.restore',
        resourceKind: 'voice_session',
        resourceId: id,
        summary: `${result.kind} → v${result.revision}`,
      });
      return result;
    },
  );
}
