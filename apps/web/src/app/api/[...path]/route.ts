import type { NextRequest } from 'next/server';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:8080';

/**
 * Same-origin proxy: the browser only ever talks to the web origin; requests
 * under /api/* are forwarded to the API service. Set-Cookie from the API is
 * relayed so sessions and CSRF cookies land in the browser.
 */
async function proxy(request: NextRequest): Promise<Response> {
  const url = new URL(request.url);
  const target = `${API_INTERNAL_URL}${url.pathname}${url.search}`;

  const headers = new Headers(request.headers);
  // The API builds absolute URLs (the Google redirect_uri) from the request
  // origin, so it must still see the browser's host, not this service name.
  if (!headers.get('x-forwarded-host')) {
    const browserHost = request.headers.get('host');
    if (browserHost) headers.set('x-forwarded-host', browserHost);
  }
  if (!headers.get('x-forwarded-proto')) {
    headers.set('x-forwarded-proto', url.protocol.replace(/:$/, ''));
  }
  headers.delete('host');
  headers.delete('connection');
  headers.delete('content-length');
  headers.delete('accept-encoding');

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch (error) {
    console.error('proxy fetch failed:', API_INTERNAL_URL, error);
    return Response.json(
      { error: { code: 'network', message: 'API unavailable.' } },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete('set-cookie');
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('transfer-encoding');
  responseHeaders.delete('content-length');
  const response = new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
  for (const cookie of upstream.headers.getSetCookie()) {
    response.headers.append('set-cookie', cookie);
  }
  return response;
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export {
  proxy as GET,
  proxy as POST,
  proxy as PUT,
  proxy as PATCH,
  proxy as DELETE,
  proxy as HEAD,
  proxy as OPTIONS,
};
