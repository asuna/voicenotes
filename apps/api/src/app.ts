import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import type { CurrentUser, WorkspaceContext } from '@voicenotes/domain';
import {
  AppError,
  ErrorCode,
  CSRF_COOKIE,
  SESSION_COOKIE,
  WORKSPACE_COOKIE,
  csrfTokensMatch,
  isAppError,
  newCsrfToken,
  newId,
} from '@voicenotes/domain';
import { isInstanceInitialized } from './modules/instance/instance.service.js';
import { getUserWorkspaceContext } from './lib/workspace-context.js';
import { registerInstanceRoutes } from './modules/instance/instance.routes.js';
import { registerUserRoutes } from './modules/instance/user.routes.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';
import { registerProviderConfigRoutes } from './modules/providers/provider.routes.js';
import { registerSessionDetailRoutes, registerUploadRoutes } from './modules/uploads/uploads.routes.js';
import { registerUploadSessionRoutes } from './modules/uploads/upload-sessions.routes.js';
import { registerMediaRoutes } from './modules/uploads/media.routes.js';
import { registerStageControlRoutes } from './modules/processing/stage-control.routes.js';
import { registerNoteRoutes } from './modules/notes/notes.routes.js';
import { registerTranscriptRoutes } from './modules/transcripts/transcript.routes.js';
import { registerNotePreviewRoutes } from './modules/notes/note-preview.routes.js';
import { registerMindMapRoutes } from './modules/notes/mindmap.routes.js';
import { registerDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import { registerShareRoutes } from './modules/shares/share.routes.js';
import { registerExportRoutes } from './modules/exports/export.routes.js';
import { registerLifecycleRoutes } from './modules/lifecycle/lifecycle.routes.js';
import { registerNotificationRoutes } from './modules/notifications/notification.routes.js';
import { registerOpsRoutes } from './modules/ops/ops.routes.js';
import { registerWorkspaceRoutes } from './modules/workspaces/workspace.routes.js';
import { registerVersionRoutes } from './modules/versions/version.routes.js';
import { registerAskRoutes } from './modules/ask/ask.routes.js';
import { registerOpenApi, registerOpenApiRoute } from './openapi/openapi.js';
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
  // Registered before the routes so the generator sees every one of them; the
  // document is served by registerOpenApiRoute at the end of this function.
  await registerOpenApi(app);

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      // Per-route limits are set at upload time; this is a coarse backstop.
      fileSize: 8 * 1024 * 1024 * 1024,
      files: 1,
    },
  });
  // Raw binary upload parts.
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_request, body, done) => {
      done(null, body as Buffer);
    },
  );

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

  // Public routes (share reads) are unauthenticated: the CSRF GET default and
  // rate limits still apply; this decorator only marks the route as public.
  app.decorate('requireAuthlessContext', async () => {});

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    const identity = await resolveSession(db, request.cookies[SESSION_COOKIE]);
    if (!identity) {
      throw new AppError(ErrorCode.Unauthorized, 'Sign in required.');
    }
    // The header is authoritative (client fetches set it). Media streams and
    // native form downloads cannot send headers, so the workspace cookie is the
    // fallback — without it those requests silently fell back to the Personal
    // Workspace and every team-workspace recording answered 404.
    // An explicit header wins; an empty one opts out of the cookie (callers that
    // mean "my default workspace" rather than "whatever the browser last used").
    const rawHeaderWorkspaceId = request.headers['x-workspace-id'];
    const headerWorkspaceId = Array.isArray(rawHeaderWorkspaceId)
      ? rawHeaderWorkspaceId[0]
      : rawHeaderWorkspaceId;
    const requestedWorkspaceId =
      headerWorkspaceId === undefined
        ? (request.cookies[WORKSPACE_COOKIE] ?? undefined)
        : headerWorkspaceId || undefined;
    const workspace = await getUserWorkspaceContext(db, identity.user.id, requestedWorkspaceId);
    if (!workspace) {
      throw new AppError(
        ErrorCode.Forbidden,
        requestedWorkspaceId
          ? 'Not a member of the requested workspace.'
          : 'No workspace membership.',
      );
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
    // Multipart size cap maps to the stable media error, not a generic 413.
    if (error.code === 'FST_PART_FILE_TOO_LARGE' || error.statusCode === 413) {
      return reply.code(400).send({
        error: {
          code: ErrorCode.MediaTooLarge,
          message: 'The file is larger than the upload limit.',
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
  registerUserRoutes(app, deps);
  registerProviderConfigRoutes(app, deps);
  registerUploadRoutes(app, deps);
  registerUploadSessionRoutes(app, deps);
  registerMediaRoutes(app, deps);
  registerStageControlRoutes(app, deps);
  registerSessionDetailRoutes(app, deps);
  registerNoteRoutes(app, deps);
  registerTranscriptRoutes(app, deps);
  registerNotePreviewRoutes(app, deps);
  registerMindMapRoutes(app, deps);
  registerDiscoveryRoutes(app, deps);
  registerShareRoutes(app, deps);
  registerExportRoutes(app, deps);
  registerLifecycleRoutes(app, deps);
  registerNotificationRoutes(app, deps);
  registerOpsRoutes(app, deps);
  registerWorkspaceRoutes(app, deps);
  registerVersionRoutes(app, deps);
  registerAskRoutes(app, deps);
  registerOpenApiRoute(app);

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
