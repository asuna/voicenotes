import { createHash, randomBytes } from 'node:crypto';

/**
 * Share tokens: >=256-bit random entropy. Access is validated against the
 * SHA-256 hash; an AES-GCM encrypted copy is kept alongside it so the owner can
 * copy the link again from the share list. No plaintext token is ever stored,
 * and no public read returns one.
 */
export function newShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashShareToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function parseShareUrlToken(urlToken: string): { id: string; token: string } | null {
  const separator = urlToken.indexOf('.');
  if (separator <= 0) return null;
  const id = urlToken.slice(0, separator);
  const token = urlToken.slice(separator + 1);
  if (!/^[0-9a-f-]{36}$/i.test(id) || token.length < 32) return null;
  return { id, token };
}

export function composeShareUrlToken(id: string, token: string): string {
  return `${id}.${token}`;
}
