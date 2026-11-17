import swagger from '@fastify/swagger';
import type { FastifyInstance, FastifySchema, RouteOptions } from 'fastify';
import { SESSION_COOKIE } from '@voicenotes/domain';
import { API_TAGS, ROUTE_DOCS, fallbackTag, type RouteDoc } from './route-docs.js';

/** The document itself, gated like every other API call. */
export const OPENAPI_PATH = '/api/openapi.json';

/**
 * Routes that exist without an entry in route-docs. The API test suite asserts
 * this stays empty, so a new endpoint cannot ship undocumented.
 */
const undocumented: string[] = [];

export function undocumentedRoutes(): string[] {
  return [...undocumented].sort();
}

/**
 * Security requirements for a route: nothing when it is public, the session
 * cookie plus the API-token Bearer scheme when it accepts either, and only the
 * cookie for routes that additionally demand a browser session.
 */
function securityFor(route: RouteOptions, app: FastifyInstance): Array<Record<string, string[]>> {
  const handlers = Array.isArray(route.preHandler) ? route.preHandler : [route.preHandler];
  if (!handlers.includes(app.requireAuth as never)) return [];
  if (handlers.includes(app.requireUserSession as never)) return [{ sessionCookie: [] }];
  return [{ sessionCookie: [] }, { bearerToken: [] }];
}

/**
 * Maps one registry entry onto the operation fields @fastify/swagger copies from
 * a route schema. This only shapes the document: routes validate with zod, so
 * nothing here can change how a request is handled.
 */
function operationFor(
  doc: RouteDoc | undefined,
  url: string,
  route: RouteOptions,
  app: FastifyInstance,
): FastifySchema {
  const security = securityFor(route, app);
  if (!doc) {
    return {
      tags: [fallbackTag(url)],
      security,
    } as FastifySchema;
  }
  return {
    tags: [doc.tag],
    summary: doc.summary,
    description: doc.description,
    security,
    ...(doc.params ? { params: doc.params } : {}),
    ...(doc.query ? { querystring: doc.query } : {}),
    ...(doc.body ? { body: doc.body } : {}),
    ...(doc.consumes ? { consumes: doc.consumes } : {}),
    ...(doc.produces ? { produces: doc.produces } : {}),
    ...(doc.response ? { response: doc.response } : {}),
  } as FastifySchema;
}

/**
 * Registers the OpenAPI document generator and the route that serves it.
 *
 * The document is built from Fastify's route table, so paths, methods and
 * whether a route needs a session are always the truth of the running server;
 * `route-docs.ts` supplies the prose and the request/response shapes. Call this
 * before the feature routes so the generator sees them all, then serve the
 * document with `registerOpenApiRoute` after them.
 */
export async function registerOpenApi(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    mode: 'dynamic',
    // HEAD mirrors every GET; they would only double the reference.
    exposeHeadRoutes: false,
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Voice Notes API',
        version: '1.0.0',
        description: [
          'The HTTP API behind the Voice Notes web app: upload spoken media, read and revise the',
          'transcript, manage notes, and share read-only links.',
          '',
          '**Authentication.** Sign in with `POST /api/auth/login`; the response sets the',
          '`vn_session` cookie, which the browser sends automatically. Every state-changing call',
          'also needs an `x-csrf-token` header whose value matches the `vn_csrf` cookie',
          '(double-submit). Both cookies come from the web origin, so a browser never handles them',
          'directly.',
          '',
          'Outside a browser, create a personal API token in Settings → Account and send it as',
          '`Authorization: Bearer <secret>`. A `read` token can only issue safe requests. Bearer',
          'requests skip the CSRF header; an invalid token is a 401, never a fallback to the cookie.',
          '',
          '**Workspace.** Work is scoped to one workspace. Send `x-workspace-id` to choose one;',
          'without it the API uses the workspace from the `vn_ws` cookie, then the personal',
          'workspace. Media streams and file downloads rely on that cookie because they cannot',
          'carry a header.',
          '',
          '**Errors.** Failures share one envelope: `{ "error": { "code", "message", "details?",',
          '"requestId?" } }`, where `code` is stable and safe to branch on.',
        ].join('\n'),
      },
      tags: API_TAGS,
      components: {
        securitySchemes: {
          sessionCookie: {
            type: 'apiKey',
            in: 'cookie',
            name: SESSION_COOKIE,
            description: 'Session cookie set by `POST /api/auth/login`.',
          },
          bearerToken: {
            type: 'http',
            scheme: 'bearer',
            description:
              'Personal API token created in Settings → Account. Send `Authorization: Bearer <secret>`. A `read` token may only issue safe requests. No `x-csrf-token` header is needed: the token is never sent automatically by a browser. Tokens cannot create, rotate or revoke tokens — those need a session.',
          },
        },
        schemas: {
          Workspace: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              kind: { type: 'string', enum: ['personal', 'team'] },
              role: { type: 'string', enum: ['owner', 'admin', 'member'] },
              memberCount: { type: 'integer' },
            },
          },
          ApiToken: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              prefix: { type: 'string', description: 'Readable start of the secret, e.g. `vn_4fA8d2Qp`.' },
              scope: { type: 'string', enum: ['read', 'full'] },
              createdAt: { type: 'string', format: 'date-time' },
              lastUsedAt: { type: 'string', format: 'date-time', nullable: true },
              expiresAt: { type: 'string', format: 'date-time', nullable: true },
            },
          },
        },
      },
    },
    transform: ({ schema, url, route }) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      const method = (methods[0] ?? 'GET').toUpperCase();
      // HEAD mirrors GET, and the spec route documents itself.
      if (method === 'HEAD' || url === OPENAPI_PATH) {
        return { schema: { ...schema, hide: true } as FastifySchema, url };
      }
      const doc = ROUTE_DOCS[`${method} ${url}`];
      if (!doc) undocumented.push(`${method} ${url}`);
      return { schema: { ...schema, ...operationFor(doc, url, route, app) }, url };
    },
  });
}

/**
 * Serves the document to signed-in users. It is deliberately not public: the
 * reference describes every endpoint the instance exposes, and only members of
 * the instance need it.
 */
export function registerOpenApiRoute(app: FastifyInstance): void {
  app.get(OPENAPI_PATH, { preHandler: app.requireAuth }, async () => app.swagger());
}
