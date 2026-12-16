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
  apiTokenAllowsMethod,
} from '@voicenotes/domain';
import { isInstanceInitialized } from './modules/instance/instance.service.js';
import { getUserWorkspaceContext } from './lib/workspace-context.js';
import { registerInstanceRoutes } from './modules/instance/instance.routes.js';
import { registerUserRoutes } from './modules/instance/user.routes.js';
import { registerGoogleOAuthRoutes } from './modules/instance/google-oauth.routes.js';
import { registerMfaRoutes } from './modules/instance/mfa.routes.js';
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
import { registerImageSummaryRoutes } from './modules/notes/image-summary.routes.js';
import { registerDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import { registerShareRoutes } from './modules/shares/share.routes.js';
import { registerExportRoutes } from './modules/exports/export.routes.js';
import { registerLifecycleRoutes } from './modules/lifecycle/lifecycle.routes.js';
import { registerNotificationRoutes } from './modules/notifications/notification.routes.js';
import { registerOpsRoutes } from './modules/ops/ops.routes.js';
import {
  isLoggedRequest,
  logLevelForStatus,
  recordRequestLog,
} from './modules/ops/request-log.js';
import { registerWorkspaceRoutes } from './modules/workspaces/workspace.routes.js';
import { registerVersionRoutes } from './modules/versions/version.routes.js';
import { registerAskRoutes } from './modules/ask/ask.routes.js';
import { registerAskExportRoutes } from './modules/ask/ask-export.routes.js';
import { registerApiTokenRoutes } from './modules/api-tokens/api-token.routes.js';
import { registerOpenApi, registerOpenApiRoute } from './openapi/openapi.js';
import { resolveSession } from './modules/instance/instance.service.js';
import { resolveApiToken } from './modules/api-tokens/api-token.service.js';
import type { AppDeps } from './app-deps.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Reads `Authorization: Bearer <secret>`; anything else is not a token. */
function readBearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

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
  /** How this request authenticated; null when the route is unauthenticated. */
  app.decorateRequest('authKind', null);
  /** Stable error code/message of the response envelope, for the ops log. */
  app.decorateRequest('requestErrorCode', null);
  app.decorateRequest('requestErrorMessage', null);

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

  // Two ways in: the browser session cookie, or a personal API token sent as
  // `Authorization: Bearer <secret>`. A Bearer header is authoritative — an
  // invalid token is a 401, never a silent fallback to the cookie.
  app.decorate('requireAuth', async (request: FastifyRequest) => {
    const bearer = readBearerToken(request.headers.authorization);
    let user: CurrentUser;
    if (bearer) {
      const token = await resolveApiToken(db, bearer);
      if (!token) {
        throw new AppError(ErrorCode.Unauthorized, 'Invalid or expired API token.');
      }
      if (!apiTokenAllowsMethod(token.scope, request.method)) {
        throw new AppError(ErrorCode.Forbidden, 'This API token is read-only.');
      }
      user = token.user;
      request.authKind = 'api_token';
    } else {
      const identity = await resolveSession(db, request.cookies[SESSION_COOKIE]);
      if (!identity) {
        throw new AppError(ErrorCode.Unauthorized, 'Sign in required.');
      }
      user = identity.user;
      request.sessionId = identity.sessionId;
      request.authKind = 'session';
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
    const workspace = await getUserWorkspaceContext(db, user.id, requestedWorkspaceId);
    if (!workspace) {
      throw new AppError(
        ErrorCode.Forbidden,
        requestedWorkspaceId
          ? 'Not a member of the requested workspace.'
          : 'No workspace membership.',
      );
    }
    request.currentUser = user;
    request.workspaceContext = workspace;
  });

  // Account security surfaces (password, API tokens) are browser-only: a leaked
  // token must not be able to mint its own replacement or lock the owner out.
  app.decorate('requireUserSession', async (request: FastifyRequest) => {
    if (request.authKind !== 'session') {
      throw new AppError(ErrorCode.Forbidden, 'This endpoint requires a browser session.');
    }
  });

  // Global guards: CSRF for state changes; uninitialized instances expose only
  // status/init and health.
  app.addHook('preHandler', async (request) => {
    const url = request.raw.url ?? '';
    if (!url.startsWith('/api/')) return;

    // API tokens are not sent automatically by a browser, so a Bearer request
    // cannot be forged cross-site and needs no CSRF double-submit. A bogus
    // Bearer header only skips this check; requireAuth still rejects it.
    if (!SAFE_METHODS.has(request.method) && !readBearerToken(request.headers.authorization)) {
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

  /**
   * The ops log records the stable error code, but error envelopes are sent
   * from several places (thrown AppErrors, explicit route replies, the not-found
   * handler). Reading the outgoing payload once covers all of them.
   */
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode < 400 || typeof payload !== 'string' || !payload.startsWith('{')) {
      return payload;
    }
    try {
      const parsed = JSON.parse(payload) as { error?: { code?: unknown; message?: unknown } };
      if (typeof parsed.error?.code === 'string') request.requestErrorCode = parsed.error.code;
      if (typeof parsed.error?.message === 'string') request.requestErrorMessage = parsed.error.message;
    } catch {
      // Not the JSON error envelope: nothing to record.
    }
    return payload;
  });

  /**
   * Ops request log: one row per finished request, so the System Administrator
   * can answer "what failed and when" without reading container logs. The log's
   * own traffic and health probes are skipped; writes are best-effort.
   */
  app.addHook('onResponse', async (request, reply) => {
    if (!env.VN_REQUEST_LOG_ENABLED) return;
    const path = (request.raw.url ?? request.url).split('?')[0] ?? request.url;
    if (!isLoggedRequest(path)) return;
    recordRequestLog(db, {
      level: logLevelForStatus(reply.statusCode),
      method: request.method,
      path,
      statusCode: reply.statusCode,
      durationMs: Math.max(0, Math.round(reply.elapsedTime)),
      requestId: request.id,
      actorUserId: request.currentUser?.id ?? null,
      actorEmail: request.currentUser?.email ?? null,
      workspaceId: request.workspaceContext?.workspaceId ?? null,
      errorCode: request.requestErrorCode,
      message: request.requestErrorMessage,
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
  registerGoogleOAuthRoutes(app, deps);
  registerMfaRoutes(app, deps);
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
  registerImageSummaryRoutes(app, deps);
  registerDiscoveryRoutes(app, deps);
  registerShareRoutes(app, deps);
  registerExportRoutes(app, deps);
  registerLifecycleRoutes(app, deps);
  registerNotificationRoutes(app, deps);
  registerOpsRoutes(app, deps);
  registerWorkspaceRoutes(app, deps);
  registerVersionRoutes(app, deps);
  registerAskRoutes(app, deps);
  registerAskExportRoutes(app, deps);
  registerApiTokenRoutes(app, deps);
  registerOpenApiRoute(app);

  return app;
}

// Application-level Fastify type augmentation.
declare module 'fastify' {
  interface FastifyRequest {
    currentUser: CurrentUser | null;
    workspaceContext: (WorkspaceContext & { workspaceName: string }) | null;
    sessionId: string | null;
    authKind: 'session' | 'api_token' | null;
    csrfCookiePending?: string;
    requestErrorCode: string | null;
    requestErrorMessage: string | null;
  }
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest) => Promise<void>;
    requireUserSession: (request: FastifyRequest) => Promise<void>;
  }
}
