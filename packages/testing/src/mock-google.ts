import { createServer, type Server } from 'node:http';

/**
 * A stand-in for Google's OAuth endpoints, used by the API suite: the token
 * endpoint accepts a code the test chose, and the userinfo endpoint returns a
 * profile the test can mutate between steps.
 */
export interface MockGoogleProfile {
  sub: string;
  email: string;
  email_verified: boolean;
  name: string;
}

export interface MockGoogleServer {
  endpoints: { authorize: string; token: string; userinfo: string };
  /** Returned by the userinfo endpoint on the next successful exchange. */
  profile: MockGoogleProfile;
  /** The single authorization code the token endpoint accepts. */
  acceptedCode: string;
  /** Access token the userinfo endpoint requires. */
  accessToken: string;
  /** When true the token endpoint answers 400, like a replayed code. */
  failTokenExchange: boolean;
  /** The form body of the last token request, for assertion. */
  lastTokenRequest: URLSearchParams | null;
  close: () => Promise<void>;
}

function readBody(request: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => resolve(body));
    request.on('error', reject);
  });
}

export function startMockGoogleServer(): Promise<MockGoogleServer> {
  const state: {
    profile: MockGoogleProfile;
    acceptedCode: string;
    accessToken: string;
    failTokenExchange: boolean;
    lastTokenRequest: URLSearchParams | null;
  } = {
    profile: {
      sub: 'google-subject-1',
      email: 'google-user@example.com',
      email_verified: true,
      name: 'Google User',
    },
    acceptedCode: 'good-code',
    accessToken: 'google-access-token',
    failTokenExchange: false,
    lastTokenRequest: null,
  };

  let baseUrl = '';

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', baseUrl || 'http://127.0.0.1');
    const respond = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };

    if (url.pathname === '/authorize') {
      // The browser would land here; tests only inspect the redirect target.
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!doctype html><title>mock google</title>');
      return;
    }

    if (url.pathname === '/token' && request.method === 'POST') {
      void readBody(request).then((body) => {
        const form = new URLSearchParams(body);
        state.lastTokenRequest = form;
        if (
          state.failTokenExchange ||
          form.get('code') !== state.acceptedCode ||
          form.get('grant_type') !== 'authorization_code' ||
          !form.get('client_id') ||
          !form.get('client_secret') ||
          !form.get('redirect_uri') ||
          !form.get('code_verifier')
        ) {
          respond(400, { error: 'invalid_grant' });
          return;
        }
        respond(200, { access_token: state.accessToken, token_type: 'Bearer', expires_in: 3600 });
      });
      return;
    }

    if (url.pathname === '/userinfo') {
      const authorization = request.headers.authorization ?? '';
      if (authorization !== `Bearer ${state.accessToken}`) {
        respond(401, { error: 'invalid_token' });
        return;
      }
      respond(200, state.profile);
      return;
    }

    respond(404, { error: 'not_found' });
  });

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('mock google has no address'));
        return;
      }
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve({
        endpoints: {
          authorize: `${baseUrl}/authorize`,
          token: `${baseUrl}/token`,
          userinfo: `${baseUrl}/userinfo`,
        },
        get profile() {
          return state.profile;
        },
        set profile(next: MockGoogleProfile) {
          state.profile = next;
        },
        get acceptedCode() {
          return state.acceptedCode;
        },
        set acceptedCode(next: string) {
          state.acceptedCode = next;
        },
        get accessToken() {
          return state.accessToken;
        },
        set accessToken(next: string) {
          state.accessToken = next;
        },
        get failTokenExchange() {
          return state.failTokenExchange;
        },
        set failTokenExchange(next: boolean) {
          state.failTokenExchange = next;
        },
        get lastTokenRequest() {
          return state.lastTokenRequest;
        },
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
