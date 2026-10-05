import { CSRF_COOKIE, SESSION_COOKIE } from '@voicenotes/domain';

/**
 * Minimal cookie-jar HTTP client for driving the real API over HTTP the way a
 * browser would: session + CSRF cookies are captured from responses and the
 * CSRF token is echoed back on state-changing requests.
 */
export class ApiClient {
  private cookies = new Map<string, string>();

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  getCookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  clearSession(): void {
    this.cookies.delete(SESSION_COOKIE);
  }

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private captureCookies(response: Response): void {
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (/expires=thu, 01 jan 1970|max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async request(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { ...options.headers };
    const cookie = this.cookieHeader();
    if (cookie) headers['cookie'] = cookie;

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
      const csrf = this.cookies.get(CSRF_COOKIE);
      if (csrf) headers['x-csrf-token'] = csrf;
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: options.body !== undefined ? { 'content-type': 'application/json', ...headers } : headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      redirect: 'manual',
    });
    this.captureCookies(response);
    return response;
  }

  get(path: string, headers?: Record<string, string>): Promise<Response> {
    return this.request('GET', path, { headers });
  }
  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    return this.request('POST', path, { body, headers });
  }
  put(path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    return this.request('PUT', path, { body, headers });
  }
  patch(path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    return this.request('PATCH', path, { body, headers });
  }
  delete(path: string, headers?: Record<string, string>): Promise<Response> {
    return this.request('DELETE', path, { headers });
  }

  /** Prime the CSRF cookie so POSTs are allowed. */
  async primeCsrf(): Promise<void> {
    if (!this.cookies.get(CSRF_COOKIE)) {
      await this.get('/api/instance/status');
    }
  }
}

export interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown>; requestId?: string };
}

export async function errorOf(response: Response): Promise<ErrorBody['error']> {
  const body = (await response.json()) as ErrorBody;
  return body.error;
}
