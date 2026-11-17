import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { ROUTE_DOCS } from '../src/openapi/route-docs.js';
import { OPENAPI_PATH, undocumentedRoutes } from '../src/openapi/openapi.js';

interface Operation {
  summary?: string;
  tags?: string[];
  security?: unknown[];
  parameters?: Array<{ name: string; in: string; required?: boolean }>;
  requestBody?: { content: Record<string, unknown> };
  responses: Record<string, { description?: string; content?: Record<string, unknown> }>;
}

interface Document {
  openapi: string;
  info: { title: string; description: string };
  tags: Array<{ name: string }>;
  components: { securitySchemes: Record<string, { type: string; scheme?: string }> };
  paths: Record<string, Record<string, Operation>>;
}

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

async function signedInClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', {
    email: 'owner@example.com',
    displayName: 'Owner',
    password: 'correct-horse-battery',
  });
  expect(init.status).toBe(201);
  return client;
}

async function loadDocument(): Promise<Document> {
  const client = await signedInClient();
  const response = await client.get(OPENAPI_PATH);
  expect(response.status).toBe(200);
  return (await response.json()) as Document;
}

/** `:id` in a Fastify route is `{id}` in OpenAPI. */
function toOpenApiPath(route: string): string {
  return route.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

describe('OpenAPI reference', () => {
  it('is gated like the rest of the API', async () => {
    await signedInClient();
    const anonymous = harness.newClient();
    const response = await anonymous.get(OPENAPI_PATH);
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('unauthorized');
  });

  it('describes every registered route and nothing else', async () => {
    const doc = await loadDocument();
    expect(doc.openapi).toBe('3.1.0');

    const documented = new Set<string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of Object.keys(item)) {
        if (METHODS.includes(method)) documented.add(`${method.toUpperCase()} ${path}`);
      }
    }

    // Every entry in the registry points at a route that really exists…
    for (const key of Object.keys(ROUTE_DOCS)) {
      expect(documented, `${key} is documented but not registered`).toContain(toOpenApiPath(key));
    }

    // …and every route is described, so new endpoints cannot ship undocumented.
    expect(undocumentedRoutes()).toEqual([]);

    // The document is generated from the route table, so a removal shows up too.
    expect(documented.size).toBe(Object.keys(ROUTE_DOCS).length);
  });

  it('groups operations by tag and marks how each one authenticates', async () => {
    const doc = await loadDocument();
    expect(doc.tags.map((tag) => tag.name)).toContain('Sessions');

    const list = doc.paths['/api/sessions'].get;
    expect(list?.tags).toEqual(['Sessions']);
    expect(list?.summary).toBe('List and search Voice Sessions');
    // Secured routes accept the session cookie or a personal API token…
    expect(list?.security).toEqual([{ sessionCookie: [] }, { bearerToken: [] }]);
    // …except the account-security surfaces, which stay browser-only so a
    // leaked token cannot mint its own replacement.
    expect(doc.paths['/api/settings/api-tokens'].post?.security).toEqual([{ sessionCookie: [] }]);
    expect(doc.paths['/api/settings/api-tokens/{id}'].delete?.security).toEqual([{ sessionCookie: [] }]);
    expect(doc.components.securitySchemes.bearerToken).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(Object.keys(doc.components.securitySchemes)).toEqual(['sessionCookie', 'bearerToken']);
    expect(list?.parameters?.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining(['q', 'tagId', 'status']),
    );
    expect(list?.responses['401'].description).toBe('Sign in required.');

    // A share read is the one public read: no cookie requirement.
    const share = doc.paths['/api/public/shares/{id}'].get;
    expect(share?.security).toEqual([]);

    // Health has no preHandler either.
    expect(doc.paths['/health/ready'].get?.security).toEqual([]);
  });

  it('describes request bodies, content types and error envelopes', async () => {
    const doc = await loadDocument();

    const upload = doc.paths['/api/uploads'].post;
    expect(Object.keys(upload?.requestBody?.content ?? {})).toEqual(['multipart/form-data']);

    const login = doc.paths['/api/auth/login'].post;
    expect(Object.keys(login?.requestBody?.content ?? {})).toEqual(['application/json']);
    expect(login?.responses['401'].description).toBe('Wrong email or password.');
    const errorSchema = login?.responses['401'].content?.['application/json'] as {
      schema?: { properties?: { error?: unknown } };
    };
    expect(errorSchema?.schema?.properties?.error).toBeDefined();

    expect(Object.keys(doc.paths['/api/sessions/{id}/export/note.md'].get?.responses['200'].content ?? {}))
      .toEqual(['text/markdown']);

    // Path parameters are required in OpenAPI.
    const rename = doc.paths['/api/sessions/{id}'].patch;
    expect(rename?.parameters).toContainEqual(expect.objectContaining({ name: 'id', in: 'path', required: true }));
  });
});
