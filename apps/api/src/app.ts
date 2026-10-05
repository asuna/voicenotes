import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import type { CurrentUser, WorkspaceContext } from '@voicenotes/domain';
import {
  AppError,
  ErrorCode,
  CSRF_COOKIE,
  SESSION_COOKIE,
  csrfTokensMatch,
  isAppError,
  newCsrfToken,
  newId,
} from '@voicenotes/domain';
import { isInstanceInitialized } from './modules/instance/instance.service.js';
import { getUserWorkspaceContext } from './lib/workspace-context.js';
import { registerInstanceRoutes } from './modules/instance/instance.routes.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';
import { registerProviderConfigRoutes } from './modules/providers/provider.routes.js';
import { resolveSession } from './modules/instance/instance.service.js';
import type { AppDeps } from './app-deps.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env, db } = deps;

  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'test' ? 'warn' : 'info',
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization'],
        censor: '[REDACTED]',
      },
    },
    genReqId: () => newId(),
    trustProxy: env.VN_TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cookie);

  app.decorateRequest('currentUser', null);
  app.decorateRequest('workspaceContext', null);
  app.decorateRequest('sessionId', null);

  // Issue a CSRF token cookie on safe /api requests (double-submit pattern).
  app.addHook('onRequest', async (request, reply) => {
    const url = request.raw.url ?? '';
    if (SAFE_METHODS.has(request.method) && url.startsWith('/api/') && !request.cookies[CSRF_COOKIE]) {
      const token = newCsrfToken();
      request.csrfCookiePending = token;
      reply.setCookie(CSRF_COOKIE, token, {
        httpOnly: false,
        sameSite: 'lax',
        secure: env.VN_COOKIE_SECURE,
        path: '/',
      });
    }
  });

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    const identity = await resolveSession(db, request.cookies[SESSION_COOKIE]);
    if (!identity) {
      throw new AppError(ErrorCode.Unauthorized, 'Sign in required.');
    }
    const workspace = await getUserWorkspaceContext(db, identity.user.id);
    if (!workspace) {
      throw new AppError(ErrorCode.Forbidden, 'No workspace membership.');
    }
    request.currentUser = identity.user;
    request.sessionId = identity.sessionId;
    request.workspaceContext = workspace;
  });

  // Global guards: CSRF for state changes; uninitialized instances expose only
  // status/init and health.
  app.addHook('preHandler', async (request) => {
    const url = request.raw.url ?? '';
    if (!url.startsWith('/api/')) return;

    if (!SAFE_METHODS.has(request.method)) {
      const header = request.headers['x-csrf-token'];
      const headerValue = Array.isArray(header) ? header[0] : header;
      if (!csrfTokensMatch(request.cookies[CSRF_COOKIE], headerValue)) {
        throw new AppError(ErrorCode.CsrfInvalid, 'Missing or invalid CSRF token.');
      }
    }

    if (
      url.startsWith('/api/instance/status') ||
      url.startsWith('/api/instance/init')
    ) {
      return;
    }
    if (!(await isInstanceInitialized(db))) {
      throw new AppError(ErrorCode.InstanceNotInitialized, 'Instance is not initialized.');
    }
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (isAppError(error)) {
      return reply.code(error.httpStatus).send({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
          requestId: request.id,
        },
      });
    }
    if (typeof error.statusCode === 'number') {
      const statusCode = error.statusCode;
      if (statusCode < 500) {
        return reply.code(statusCode).send({
          error: {
            code: ErrorCode.ValidationError,
            message: error.message,
            requestId: request.id,
          },
        });
      }
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({
      error: { code: ErrorCode.InternalError, message: 'Internal error.', requestId: request.id },
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({
      error: { code: ErrorCode.NotFound, message: 'Not found.' },
    });
  });

  registerHealthRoutes(app, deps);
  registerInstanceRoutes(app, deps);
  registerProviderConfigRoutes(app, deps);

  return app;
}

// Application-level Fastify type augmentation.
declare module 'fastify' {
  interface FastifyRequest {
    currentUser: CurrentUser | null;
    workspaceContext: (WorkspaceContext & { workspaceName: string }) | null;
    sessionId: string | null;
    csrfCookiePending?: string;
  }
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest) => Promise<void>;
  }
}
