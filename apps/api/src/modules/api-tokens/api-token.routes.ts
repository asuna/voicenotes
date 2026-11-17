import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  AppError,
  CreateApiTokenInputSchema,
  ErrorCode,
  RotateApiTokenInputSchema,
} from '@voicenotes/domain';
import { parseBody } from '../../lib/parse.js';
import { recordAudit } from '../../lib/audit.js';
import type { AppDeps } from '../../app-deps.js';
import { createApiToken, listApiTokens, revokeApiToken, rotateApiToken } from './api-token.service.js';

const TokenParamsSchema = z.object({ id: z.string().uuid() });

function parseTokenParams(params: unknown): { id: string } {
  const result = TokenParamsSchema.safeParse(params);
  if (!result.success) {
    // A malformed id cannot name one of this user's tokens.
    throw new AppError(ErrorCode.NotFound, 'API token not found.');
  }
  return result.data;
}

/**
 * Personal API tokens (Settings → Account). Listing works for any authenticated
 * caller; creating, rotating and revoking require a browser session, so a
 * leaked token cannot mint a replacement that outlives its revocation.
 */
export function registerApiTokenRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/settings/api-tokens', { preHandler: app.requireAuth }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const tokens = await listApiTokens(deps.db, request.currentUser!.id);
    return { tokens };
  });

  app.post(
    '/api/settings/api-tokens',
    { preHandler: [app.requireAuth, app.requireUserSession] },
    async (request, reply) => {
      const userId = request.currentUser!.id;
      const input = parseBody(request.body, CreateApiTokenInputSchema);
      const { secret, token } = await createApiToken(deps.db, userId, input);
      await recordAudit(deps.db, {
        workspaceId: null,
        actorUserId: userId,
        action: 'api_token.create',
        resourceKind: 'api_token',
        resourceId: token.id,
        summary: token.name,
      });
      // The raw secret leaves the server exactly once.
      reply.header('cache-control', 'no-store').code(201);
      return { apiToken: token, secret };
    },
  );

  app.post(
    '/api/settings/api-tokens/:id/rotate',
    { preHandler: [app.requireAuth, app.requireUserSession] },
    async (request, reply) => {
      const userId = request.currentUser!.id;
      const { id } = parseTokenParams(request.params);
      const input = parseBody(request.body ?? {}, RotateApiTokenInputSchema);
      const { secret, token } = await rotateApiToken(deps.db, userId, id, input.expiresAt);
      await recordAudit(deps.db, {
        workspaceId: null,
        actorUserId: userId,
        action: 'api_token.rotate',
        resourceKind: 'api_token',
        resourceId: token.id,
        summary: token.name,
      });
      reply.header('cache-control', 'no-store');
      return { apiToken: token, secret };
    },
  );

  app.delete(
    '/api/settings/api-tokens/:id',
    { preHandler: [app.requireAuth, app.requireUserSession] },
    async (request, reply) => {
      const userId = request.currentUser!.id;
      const { id } = parseTokenParams(request.params);
      await revokeApiToken(deps.db, userId, id);
      await recordAudit(deps.db, {
        workspaceId: null,
        actorUserId: userId,
        action: 'api_token.revoke',
        resourceKind: 'api_token',
        resourceId: id,
      });
      reply.code(204);
      return null;
    },
  );
}
