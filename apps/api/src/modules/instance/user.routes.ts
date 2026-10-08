import type { FastifyInstance } from 'fastify';
import { CreateUserInputSchema, ErrorCode, AppError, SESSION_COOKIE, SESSION_IDLE_TTL_MS } from '@voicenotes/domain';
import { parseBody } from '../../lib/parse.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { clientKeyOf } from './instance.routes.js';
import { isOpenRegistrationEnabled, loginWithPassword, provisionUser } from './instance.service.js';
import { getUserWorkspaceContext } from '../../lib/workspace-context.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

export function registerUserRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post('/api/auth/register', async (request, reply) => {
    await enforceRateLimit(deps.redis, RATE_LIMITS.registration, clientKeyOf(request));
    if (!(await isOpenRegistrationEnabled(deps.db))) {
      throw new AppError(ErrorCode.Forbidden, 'Open registration is disabled.');
    }
    const input = parseBody(request.body, CreateUserInputSchema);
    const { workspaceId } = await provisionUser(deps.db, deps.hasher, input);
    const { token, identity } = await loginWithPassword(deps.db, deps.hasher, input);
    const workspace = await getUserWorkspaceContext(deps.db, identity.user.id);
    if (!workspace || workspace.workspaceId !== workspaceId) {
      throw new AppError(ErrorCode.InternalError, 'Personal Workspace provisioning failed.');
    }
    await recordAudit(deps.db, {
      workspaceId,
      actorUserId: identity.user.id,
      action: 'user.register',
      resourceKind: 'user',
      resourceId: identity.user.id,
    });
    reply
      .setCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: deps.env.VN_COOKIE_SECURE,
        path: '/',
        maxAge: Math.floor(SESSION_IDLE_TTL_MS / 1000),
      })
      .code(201);
    return {
      user: identity.user,
      workspace: {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        kind: workspace.workspaceKind,
        role: workspace.role,
      },
    };
  });
}
