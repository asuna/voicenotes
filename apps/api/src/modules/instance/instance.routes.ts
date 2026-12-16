import type { FastifyInstance } from 'fastify';
import {
  AppError,
  ErrorCode,
  InstanceInitInputSchema,
  LoginInputSchema,
  MfaLoginInputSchema,
  SESSION_COOKIE,
  SESSION_IDLE_TTL_MS,
} from '@voicenotes/domain';
import { listUserWorkspaces } from '../workspaces/workspace.service.js';
import { parseBody } from '../../lib/parse.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { getUserWorkspaceContext } from '../../lib/workspace-context.js';
import {
  initializeInstance,
  isInstanceInitialized,
  isOpenRegistrationEnabled,
  beginPasswordLogin,
  completeMfaLogin,
  loginWithPassword,
  revokeSession,
} from './instance.service.js';
import { resolveGoogleOAuthConfig } from './google-oauth.service.js';
import type { AppDeps } from '../../app-deps.js';

export function clientKeyOf(request: { ip: string }): string {
  // Fastify derives ip from forwarding headers only when VN_TRUST_PROXY explicitly enables it.
  return request.ip;
}

export function sessionCookieOptions(env: AppDeps['env']) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.VN_COOKIE_SECURE,
    path: '/',
  } as const;
}

export function registerInstanceRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, redis, env, hasher } = deps;

  app.get('/api/instance/status', async () => {
    const google = await resolveGoogleOAuthConfig(db, env, deps.cipher);
    return {
      initialized: await isInstanceInitialized(db),
      registrationEnabled: await isOpenRegistrationEnabled(db),
      // The login page decides whether to offer Google; a disabled or
      // unconfigured deployment simply omits the button.
      googleOAuthEnabled: google.enabled,
    };
  });

  app.post('/api/instance/init', async (request, reply) => {
    await enforceRateLimit(redis, RATE_LIMITS.instanceInit, clientKeyOf(request));
    const input = parseBody(request.body, InstanceInitInputSchema);

    await initializeInstance(db, hasher, input);
    // The initializer is signed in immediately; the instance now has its single user.
    const { token, identity } = await loginWithPassword(db, hasher, {
      email: input.email,
      password: input.password,
    });
    const workspace = await getUserWorkspaceContext(db, identity.user.id);

    reply
      .setCookie(SESSION_COOKIE, token, {
        ...sessionCookieOptions(env),
        maxAge: Math.floor(SESSION_IDLE_TTL_MS / 1000),
      })
      .code(201);
    return {
      user: identity.user,
      workspace: workspace && {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        kind: workspace.workspaceKind,
        role: workspace.role,
      },
    };
  });

  app.post('/api/auth/login', async (request, reply) => {
    await enforceRateLimit(redis, { ...RATE_LIMITS.login, limit: env.VN_LOGIN_RATE_LIMIT }, clientKeyOf(request));
    const input = parseBody(request.body, LoginInputSchema);

    const result = await beginPasswordLogin(db, hasher, input);
    if (result.mfaRequired) {
      reply.header('cache-control', 'no-store').code(200);
      return { mfaRequired: true, challengeToken: result.challengeToken };
    }
    const { token, identity } = result;
    const workspace = await getUserWorkspaceContext(db, identity.user.id);

    reply
      .setCookie(SESSION_COOKIE, token, {
        ...sessionCookieOptions(env),
        maxAge: Math.floor(SESSION_IDLE_TTL_MS / 1000),
      })
      .code(200);
    return {
      user: identity.user,
      workspace: workspace && {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        kind: workspace.workspaceKind,
        role: workspace.role,
      },
    };
  });

  app.post('/api/auth/login/mfa', async (request, reply) => {
    await enforceRateLimit(redis, RATE_LIMITS.mfaVerify, clientKeyOf(request));
    const input = parseBody(request.body, MfaLoginInputSchema);
    const { token, identity } = await completeMfaLogin(db, deps.cipher, input);
    const workspace = await getUserWorkspaceContext(db, identity.user.id);

    reply
      .setCookie(SESSION_COOKIE, token, {
        ...sessionCookieOptions(env),
        maxAge: Math.floor(SESSION_IDLE_TTL_MS / 1000),
      })
      .header('cache-control', 'no-store')
      .code(200);
    return {
      user: identity.user,
      workspace: workspace && {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        kind: workspace.workspaceKind,
        role: workspace.role,
      },
    };
  });

  app.post('/api/auth/logout', { preHandler: app.requireAuth }, async (request, reply) => {
    if (request.sessionId) {
      await revokeSession(db, request.sessionId, 'user_logout');
    }
    reply.clearCookie(SESSION_COOKIE, sessionCookieOptions(env));
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: app.requireAuth }, async (request) => {
    const workspace = request.workspaceContext!;
    const memberships = await listUserWorkspaces(db, request.currentUser!.id);
    return {
      user: request.currentUser,
      workspace: {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        kind: workspace.workspaceKind,
        role: workspace.role,
      },
      workspaces: memberships.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        role: row.role,
        memberCount: row.memberCount,
      })),
    };
  });
}
