import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { apiTokens, users, type Db } from '@voicenotes/db';
import {
  API_TOKEN_LIMIT_PER_USER,
  AppError,
  ErrorCode,
  apiTokenDisplayPrefix,
  hashApiToken,
  isApiTokenLive,
  newApiTokenSecret,
  newId,
  type ApiTokenScope,
  type CreateApiTokenInput,
  type CurrentUser,
} from '@voicenotes/domain';

/** What a Bearer secret resolves to: the token's owner, identity and scope. */
export interface ApiTokenIdentity {
  tokenId: string;
  scope: ApiTokenScope;
  user: CurrentUser;
}

/** The token as the API exposes it — never the secret or its hash. */
export interface ApiTokenDto {
  id: string;
  name: string;
  prefix: string;
  scope: ApiTokenScope;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

function toDto(row: {
  id: string;
  name: string;
  tokenPrefix: string;
  scope: ApiTokenScope;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
}): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.tokenPrefix,
    scope: row.scope,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: iso(row.lastUsedAt),
    expiresAt: iso(row.expiresAt),
  };
}

function parseExpiry(value: string, now: Date): Date {
  const expiresAt = new Date(value);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) {
    throw new AppError(ErrorCode.ValidationError, 'The expiry must be a future date.', {
      fieldErrors: { expiresAt: ['The expiry must be a future date.'] },
    });
  }
  return expiresAt;
}

/**
 * Resolves a raw Bearer secret to a live token and its owner. Unknown, revoked,
 * expired and disabled-owner tokens are indistinguishable: the caller answers
 * 401 either way. Last use is recorded at most once an hour, like sessions.
 */
export async function resolveApiToken(
  db: Db,
  rawSecret: string,
  now: Date = new Date(),
): Promise<ApiTokenIdentity | null> {
  const rows = await db
    .select({
      tokenId: apiTokens.id,
      scope: apiTokens.scope,
      revokedAt: apiTokens.revokedAt,
      expiresAt: apiTokens.expiresAt,
      lastUsedAt: apiTokens.lastUsedAt,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      locale: users.locale,
      isSystemAdmin: users.isSystemAdmin,
      disabledAt: users.disabledAt,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashApiToken(rawSecret)))
    .limit(1);

  const row = rows[0];
  if (!row || row.disabledAt !== null) return null;
  if (!isApiTokenLive({ revokedAt: row.revokedAt, expiresAt: row.expiresAt }, now)) return null;

  if (row.lastUsedAt === null || now.getTime() - row.lastUsedAt.getTime() > 60 * 60 * 1000) {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.tokenId));
  }

  return {
    tokenId: row.tokenId,
    scope: row.scope,
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      locale: row.locale as CurrentUser['locale'],
      isSystemAdmin: row.isSystemAdmin,
    },
  };
}

/** Live tokens only: revoked and expired rows stay for the record, out of sight. */
export async function listApiTokens(db: Db, userId: string, now: Date = new Date()): Promise<ApiTokenDto[]> {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    )
    .orderBy(apiTokens.createdAt);
  return rows.map(toDto);
}

/** Creates a token and returns the raw secret once; only its hash is persisted. */
export async function createApiToken(
  db: Db,
  userId: string,
  input: CreateApiTokenInput,
  now: Date = new Date(),
): Promise<{ secret: string; token: ApiTokenDto }> {
  const live = await listApiTokens(db, userId, now);
  if (live.length >= API_TOKEN_LIMIT_PER_USER) {
    throw new AppError(
      ErrorCode.Conflict,
      `You can keep at most ${API_TOKEN_LIMIT_PER_USER} API tokens. Revoke one first.`,
    );
  }
  const secret = newApiTokenSecret();
  const expiresAt = input.expiresAt ? parseExpiry(input.expiresAt, now) : null;
  const rows = await db
    .insert(apiTokens)
    .values({
      id: newId(),
      userId,
      name: input.name,
      tokenHash: hashApiToken(secret),
      tokenPrefix: apiTokenDisplayPrefix(secret),
      scope: input.scope,
      createdAt: now,
      expiresAt,
    })
    .returning();
  return { secret, token: toDto(rows[0]!) };
}

/**
 * Rotates a live token: a new secret replaces the old hash, so the previous
 * secret stops working immediately while the name, scope and creation date
 * stay. An omitted expiry keeps the current one; `null` never expires.
 */
export async function rotateApiToken(
  db: Db,
  userId: string,
  tokenId: string,
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): Promise<{ secret: string; token: ApiTokenDto }> {
  const existing = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .limit(1);
  const row = existing[0];
  if (!row) {
    throw new AppError(ErrorCode.NotFound, 'API token not found.');
  }
  const secret = newApiTokenSecret();
  const nextExpiry =
    expiresAt === undefined ? row.expiresAt : expiresAt === null ? null : parseExpiry(expiresAt, now);
  const rows = await db
    .update(apiTokens)
    .set({
      tokenHash: hashApiToken(secret),
      tokenPrefix: apiTokenDisplayPrefix(secret),
      expiresAt: nextExpiry,
    })
    .where(eq(apiTokens.id, row.id))
    .returning();
  return { secret, token: toDto(rows[0]!) };
}

/** Revokes rather than deletes: the row keeps the history of what existed. */
export async function revokeApiToken(
  db: Db,
  userId: string,
  tokenId: string,
  now: Date = new Date(),
): Promise<void> {
  const rows = await db
    .update(apiTokens)
    .set({ revokedAt: now, revokedReason: 'revoked_by_user' })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (rows.length === 0) {
    throw new AppError(ErrorCode.NotFound, 'API token not found.');
  }
}
