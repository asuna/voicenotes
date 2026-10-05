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
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    });
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
