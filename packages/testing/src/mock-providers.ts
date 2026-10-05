import { createServer, type Server } from 'node:http';

export interface MockProviderServer {
  baseUrl: string;
  close: () => Promise<void>;
}

/**
 * Controlled provider endpoints for contract tests: success, auth failure,
 * timeout (slow), malformed payload, and wrong-shape responses. Routes:
 *   /openai/v1/models          Bearer auth; 200 {data:[…]}
 *   /elevenlabs/v1/user        xi-api-key auth; 200 {…}
 *   /unreachable/...           connection reset
 *   /slow/...                  6s delay (probe timeout is 5s)
 *   /malformed/...             200 non-JSON
 *   /wrongshape/...            200 JSON without expected fields
 * Auth is accepted only for the literal key "good-key".
 */
export function startMockProviderServer(): Promise<MockProviderServer> {
  const server: Server = createServer((request, response) => {
    const url = request.url ?? '';
    const respond = (status: number, body: unknown, type = 'application/json') => {
      response.writeHead(status, { 'content-type': type });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    };

    const bearer = request.headers.authorization ?? '';
    const xiKey = request.headers['xi-api-key'] ?? '';
    const authorized =
      bearer === 'Bearer good-key' || (xiKey !== '' && xiKey === 'good-key');

    if (url.startsWith('/openai/v1/models')) {
      if (!authorized) return respond(401, { error: { message: 'bad key' } });
      return respond(200, { object: 'list', data: [{ id: 'whisper-1' }, { id: 'gpt-4o-mini' }] });
    }
    if (url.startsWith('/elevenlabs/v1/user')) {
      if (!authorized) return respond(401, { detail: { status: 'invalid_api_key' } });
      return respond(200, { subscription: { tier: 'mock' } });
    }
    if (url.startsWith('/slow/')) {
      setTimeout(() => respond(200, { ok: true }), 6_000);
      return;
    }
    if (url.startsWith('/malformed/')) {
      return respond(200, 'this is not json', 'text/plain');
    }
    if (url.startsWith('/wrongshape/')) {
      return respond(200, { unexpected: true });
    }
    if (url.startsWith('/unreachable/')) {
      response.destroy();
      return;
    }
    respond(404, { error: 'not found' });
  });

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('no address'));
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((resolveClose) => {
            server.closeAllConnections?.();
            server.close(() => resolveClose());
          }),
      });
    });
    server.on('error', reject);
  });
}
