import { NextResponse, type NextRequest } from 'next/server';

const CSRF_COOKIE = 'vn_csrf';

/**
 * Guarantees a CSRF token cookie exists before any page renders, so client
 * POSTs can always double-submit. (The API also issues one on /api GETs; this
 * covers flows that never touch /api first.)
 */
export function middleware(request: NextRequest) {
  const response = NextResponse.next();
  if (!request.cookies.get(CSRF_COOKIE)) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const token = Buffer.from(bytes).toString('base64url');
    const httpsUpgrade =
      request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https' ||
      request.nextUrl.protocol === 'https:';
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'lax',
      // Mirrors the API's VN_COOKIE_SECURE; HTTPS upgrades always get Secure.
      secure: process.env.VN_COOKIE_SECURE === 'true' || httpsUpgrade,
      path: '/',
    });
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
