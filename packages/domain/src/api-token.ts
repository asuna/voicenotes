import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

/**
 * Personal API tokens let non-browser clients act as their owner. The raw
 * secret is shown once, at creation or rotation, and only its SHA-256 hash is
 * persisted — the same rule browser sessions follow.
 */
export const API_TOKEN_PREFIX = 'vn_';

/** How much of a secret stays readable, so an owner can tell two tokens apart
 * in the list without the secret being usable. */
const VISIBLE_PREFIX_LENGTH = 8;

/** `read` tokens may only issue safe requests; `full` tokens act as the user. */
export const API_TOKEN_SCOPES = ['read', 'full'] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const API_TOKEN_NAME_MAX = 60;
export const API_TOKEN_LIMIT_PER_USER = 20;

const ExpiresAtSchema = z.string().datetime().optional();

export const CreateApiTokenInputSchema = z.object({
  name: z.string().trim().min(1).max(API_TOKEN_NAME_MAX),
  scope: z.enum(API_TOKEN_SCOPES),
  expiresAt: ExpiresAtSchema,
});
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInputSchema>;

/** Rotation either keeps the current expiry or replaces it; `null` never expires. */
export const RotateApiTokenInputSchema = z.object({
  expiresAt: z.string().datetime().nullable().optional(),
});
export type RotateApiTokenInput = z.infer<typeof RotateApiTokenInputSchema>;

export function newApiTokenSecret(): string {
  return API_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function apiTokenDisplayPrefix(secret: string): string {
  return secret.slice(0, API_TOKEN_PREFIX.length + VISIBLE_PREFIX_LENGTH);
}

export function hashApiToken(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function isApiTokenLive(
  token: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): boolean {
  return token.revokedAt === null && (token.expiresAt === null || token.expiresAt > now);
}

/** Read-only tokens are refused anything that is not a safe request. */
export function apiTokenAllowsMethod(scope: ApiTokenScope, method: string): boolean {
  return scope === 'full' || ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}
