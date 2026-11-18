import 'server-only';
import { cookies, headers as requestHeaderStore } from 'next/headers';

export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:8080';

/**
 * Server-side API access: forwards the browser's cookies so session auth works
 * for SSR, and returns null on any failure instead of throwing into render.
 *
 * The browser-facing origin travels along as `x-forwarded-*` too: the API builds
 * absolute URLs (the Google redirect_uri) from it, and without it a proxy-linked
 * deployment would see only the internal service address.
 */
export async function apiFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response | null> {
  try {
    const incoming = await requestHeaderStore();
    const [requestHeaders, csrfCookie, workspaceCookie] = await Promise.all([
      incoming.get('cookie'),
      (await cookies()).get('vn_csrf')?.value,
      (await cookies()).get('vn_ws')?.value,
    ]);
    const headers = new Headers(init.headers);
    if (requestHeaders) headers.set('cookie', requestHeaders);
    const browserHost = incoming.get('x-forwarded-host') ?? incoming.get('host');
    if (browserHost) headers.set('x-forwarded-host', browserHost);
    const browserProto = incoming.get('x-forwarded-proto');
    if (browserProto) headers.set('x-forwarded-proto', browserProto);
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
