import 'server-only';
import { cookies, headers as requestHeaderStore } from 'next/headers';

export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:8080';

/**
 * Server-side API access: forwards the browser's cookies so session auth works
 * for SSR, and returns null on any failure instead of throwing into render.
 */
export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response | null> {
  try {
    const [requestHeaders, csrfCookie, workspaceCookie] = await Promise.all([
      (await requestHeaderStore()).get('cookie'),
      (await cookies()).get('vn_csrf')?.value,
      (await cookies()).get('vn_ws')?.value,
    ]);
    const headers = new Headers(init.headers);
    if (requestHeaders) headers.set('cookie', requestHeaders);
    if (workspaceCookie) headers.set('x-workspace-id', workspaceCookie);
    const method = (init.method ?? 'GET').toUpperCase();
    if (csrfCookie && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      headers.set('x-csrf-token', csrfCookie);
    }
    return await fetch(`${API_INTERNAL_URL}${path}`, {
      ...init,
      headers,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return null;
  }
}
