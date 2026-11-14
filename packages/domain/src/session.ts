import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Browser session rules. Raw tokens are shown once (cookie) and only their
 * SHA-256 hash is persisted.
 */
export const SESSION_COOKIE = 'vn_session';
export const CSRF_COOKIE = 'vn_csrf';
/**
 * The browser records the active workspace here so requests that cannot carry
 * the `x-workspace-id` header — <audio> streams, native form downloads — still
 * resolve to the workspace the user is looking at.
 */
export const WORKSPACE_COOKIE = 'vn_ws';

export const SESSION_IDLE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days of inactivity
export const SESSION_ABSOLUTE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // hard ceiling

export interface SessionExpiry {
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export function newSessionExpiry(now: Date): SessionExpiry {
  return {
    idleExpiresAt: new Date(now.getTime() + SESSION_IDLE_TTL_MS),
    absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
  };
}

/** Rolling expiry: each use extends the idle window up to the absolute ceiling. */
export function refreshedIdleExpiry(current: SessionExpiry, now: Date): Date {
  const next = new Date(now.getTime() + SESSION_IDLE_TTL_MS);
  return next > current.absoluteExpiresAt ? current.absoluteExpiresAt : next;
}

export function isSessionLive(
  session: { revokedAt: Date | null; idleExpiresAt: Date; absoluteExpiresAt: Date },
  now: Date,
): boolean {
  return (
    session.revokedAt === null &&
    session.idleExpiresAt > now &&
    session.absoluteExpiresAt > now
  );
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

export function csrfTokensMatch(cookieValue: string | undefined, headerValue: string | undefined): boolean {
  if (!cookieValue || !headerValue) return false;
  const a = Buffer.from(cookieValue, 'utf8');
  const b = Buffer.from(headerValue, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Password hashing is behind an interface so the domain stays dependency-light. */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** PHC hash first, plaintext second — matches the argon2 convention. */
  verify(passwordHash: string, password: string): Promise<boolean>;
}
