import type { FastifyInstance } from 'fastify';
import {
  MfaConfirmInputSchema,
  MfaDisableInputSchema,
} from '@voicenotes/domain';
import { parseBody } from '../../lib/parse.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { recordAudit } from '../../lib/audit.js';
import type { AppDeps } from '../../app-deps.js';
import {
  confirmMfaSetup,
  disableMfa,
  getUserMfaStatus,
  startMfaSetup,
} from './mfa.service.js';

/** Self-service MFA enrollment and removal (Settings → Account). */
export function registerMfaRoutes(app: FastifyInstance, deps: AppDeps): void {
  const guard = { preHandler: [app.requireAuth, app.requireUserSession] };

  app.get('/api/settings/mfa', guard, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    return getUserMfaStatus(deps.db, request.currentUser!.id);
  });

  app.post('/api/settings/mfa/setup', guard, async (request, reply) => {
    const userId = request.currentUser!.id;
    await enforceRateLimit(deps.redis, RATE_LIMITS.mfaManage, userId);
    const setup = await startMfaSetup(deps.db, deps.cipher, {
      userId,
      email: request.currentUser!.email,
    });
    reply.header('cache-control', 'no-store');
    return setup;
  });

  app.post('/api/settings/mfa/confirm', guard, async (request, reply) => {
    const userId = request.currentUser!.id;
    await enforceRateLimit(deps.redis, RATE_LIMITS.mfaManage, userId);
    const input = parseBody(request.body, MfaConfirmInputSchema);
    const { recoveryCodes } = await confirmMfaSetup(deps.db, deps.cipher, userId, input.code);
    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: userId,
      action: 'user.mfa_enable',
      resourceKind: 'user',
      resourceId: userId,
    });
    reply.header('cache-control', 'no-store');
    return { enabled: true, recoveryCodes };
  });

  app.post('/api/settings/mfa/disable', guard, async (request) => {
    const userId = request.currentUser!.id;
    await enforceRateLimit(deps.redis, RATE_LIMITS.mfaManage, userId);
    const input = parseBody(request.body, MfaDisableInputSchema);
    await disableMfa(deps.db, deps.hasher, deps.cipher, {
      userId,
      currentSessionId: request.sessionId,
      password: input.password,
      code: input.code,
    });
    await recordAudit(deps.db, {
      workspaceId: null,
      actorUserId: userId,
      action: 'user.mfa_disable',
      resourceKind: 'user',
      resourceId: userId,
    });
    return { enabled: false };
  });
}
