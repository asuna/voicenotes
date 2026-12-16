import { and, count, eq, gt, isNotNull, isNull, ne } from 'drizzle-orm';
import type { Db } from '@voicenotes/db';
import { authIdentities, authSessions, mfaRecoveryCodes, users } from '@voicenotes/db';
import {
  AppError,
  ErrorCode,
  MFA_CHALLENGE_TTL_MS,
  MFA_SETUP_TTL_MS,
  hashSessionToken,
  newId,
  newSessionToken,
  type PasswordHasher,
} from '@voicenotes/domain';
import type { CredentialCipher } from '../../lib/credential-crypto.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../../lib/totp.js';

export interface MfaStatus {
  enabled: boolean;
  hasPassword: boolean;
  recoveryCodesRemaining: number;
}

export interface MfaSetupStart {
  secret: string;
  otpauthUri: string;
}

export async function getUserMfaStatus(db: Db, userId: string): Promise<MfaStatus> {
  const userRows = await db
    .select({
      enabledAt: users.mfaEnabledAt,
      secretCiphertext: users.mfaTotpSecretCiphertext,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = userRows[0];
  if (!user) throw new AppError(ErrorCode.NotFound, 'User not found.');
  const passwordRows = await db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.method, 'password'),
        isNotNull(authIdentities.secretHash),
      ),
    )
    .limit(1);
  const remainingRows = await db
    .select({ value: count() })
    .from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
  return {
    enabled: user.enabledAt !== null && user.secretCiphertext !== null,
    hasPassword: passwordRows.length > 0,
    recoveryCodesRemaining: Number(remainingRows[0]?.value ?? 0),
  };
}

async function assertPasswordIdentity(db: Db, userId: string): Promise<void> {
  const rows = await db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.method, 'password'),
        isNotNull(authIdentities.secretHash),
      ),
    )
    .limit(1);
  if (rows.length === 0) {
    throw new AppError(
      ErrorCode.Conflict,
      'MFA applies to password sign-in; this account has no password identity.',
      { reason: 'no_password_identity' },
    );
  }
}

export async function startMfaSetup(
  db: Db,
  cipher: CredentialCipher,
  input: { userId: string; email: string },
  now: Date = new Date(),
): Promise<MfaSetupStart> {
  const userRows = await db
    .select({
      enabledAt: users.mfaEnabledAt,
      secretCiphertext: users.mfaTotpSecretCiphertext,
    })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);
  const user = userRows[0];
  if (!user) throw new AppError(ErrorCode.NotFound, 'User not found.');
  if (user.enabledAt !== null && user.secretCiphertext !== null) {
    throw new AppError(ErrorCode.Conflict, 'MFA is already enabled.');
  }
  await assertPasswordIdentity(db, input.userId);
  const secret = generateTotpSecret();
  await db
    .update(users)
    .set({
      mfaPendingSecretCiphertext: cipher.encrypt(secret),
      mfaPendingExpiresAt: new Date(now.getTime() + MFA_SETUP_TTL_MS),
      updatedAt: now,
    })
    .where(eq(users.id, input.userId));
  return { secret, otpauthUri: otpauthUri({ account: input.email, secret }) };
}

export async function confirmMfaSetup(
  db: Db,
  cipher: CredentialCipher,
  userId: string,
  code: string,
  now: Date = new Date(),
): Promise<{ recoveryCodes: string[] }> {
  const rows = await db
    .select({
      enabledAt: users.mfaEnabledAt,
      pendingCiphertext: users.mfaPendingSecretCiphertext,
      pendingExpiresAt: users.mfaPendingExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = rows[0];
  if (!user) throw new AppError(ErrorCode.NotFound, 'User not found.');
  if (user.enabledAt !== null) throw new AppError(ErrorCode.Conflict, 'MFA is already enabled.');
  if (
    !user.pendingCiphertext ||
    !user.pendingExpiresAt ||
    user.pendingExpiresAt.getTime() <= now.getTime()
  ) {
    throw new AppError(ErrorCode.ValidationError, 'MFA setup expired. Start setup again.');
  }
  const secret = cipher.decrypt(user.pendingCiphertext);
  if (!verifyTotp(secret, code, now.getTime())) {
    throw new AppError(ErrorCode.InvalidMfaCode, 'That verification code is not valid.');
  }
  const recoveryCodes = generateRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        mfaEnabledAt: now,
        mfaTotpSecretCiphertext: user.pendingCiphertext,
        mfaPendingSecretCiphertext: null,
        mfaPendingExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
    await tx.insert(mfaRecoveryCodes).values(
      recoveryCodes.map((codeValue) => ({
        id: newId(),
        userId,
        codeHash: hashRecoveryCode(codeValue),
        createdAt: now,
      })),
    );
  });
  return { recoveryCodes };
}

export async function verifySecondFactor(
  db: Db,
  cipher: CredentialCipher,
  userId: string,
  code: string,
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await db
    .select({
      enabledAt: users.mfaEnabledAt,
      secretCiphertext: users.mfaTotpSecretCiphertext,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = rows[0];
  if (!user || user.enabledAt === null || !user.secretCiphertext) return false;
  const secret = cipher.decrypt(user.secretCiphertext);
  if (/^\d{6}$/.test(code.trim())) {
    if (verifyTotp(secret, code.trim(), now.getTime())) return true;
  }
  if (normalizeRecoveryCode(code).length < 8) return false;
  const [consumed] = await db
    .update(mfaRecoveryCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(mfaRecoveryCodes.userId, userId),
        eq(mfaRecoveryCodes.codeHash, hashRecoveryCode(code)),
        isNull(mfaRecoveryCodes.usedAt),
      ),
    )
    .returning({ id: mfaRecoveryCodes.id });
  return Boolean(consumed);
}

async function verifyPassword(db: Db, hasher: PasswordHasher, userId: string, password: string): Promise<void> {
  const rows = await db
    .select({ secretHash: authIdentities.secretHash })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.method, 'password')))
    .limit(1);
  const hash = rows[0]?.secretHash;
  if (!hash || !(await hasher.verify(hash, password))) {
    throw new AppError(ErrorCode.InvalidCredentials, 'Current password is incorrect.');
  }
}

export async function disableMfa(
  db: Db,
  hasher: PasswordHasher,
  cipher: CredentialCipher,
  input: { userId: string; currentSessionId: string | null; password: string; code: string },
  now: Date = new Date(),
): Promise<void> {
  const status = await getUserMfaStatus(db, input.userId);
  if (!status.enabled) throw new AppError(ErrorCode.Conflict, 'MFA is not enabled.');
  await verifyPassword(db, hasher, input.userId, input.password);
  if (!(await verifySecondFactor(db, cipher, input.userId, input.code, now))) {
    throw new AppError(ErrorCode.InvalidMfaCode, 'That verification code is not valid.');
  }
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        mfaEnabledAt: null,
        mfaTotpSecretCiphertext: null,
        mfaPendingSecretCiphertext: null,
        mfaPendingExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, input.userId));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, input.userId));
    await tx
      .update(authSessions)
      .set({ revokedAt: now, revokedReason: 'mfa_disabled' })
      .where(
        and(
          eq(authSessions.userId, input.userId),
          eq(authSessions.purpose, 'browser'),
          isNull(authSessions.revokedAt),
          input.currentSessionId ? ne(authSessions.id, input.currentSessionId) : undefined,
        ),
      );
  });
}

/** System Administrator recovery path: clears MFA and ends all target sessions. */
export async function resetUserMfaById(db: Db, userId: string, now: Date = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const target = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!target[0]) throw new AppError(ErrorCode.NotFound, 'User not found.');
    await tx
      .update(users)
      .set({
        mfaEnabledAt: null,
        mfaTotpSecretCiphertext: null,
        mfaPendingSecretCiphertext: null,
        mfaPendingExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(users.id, userId));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
    await tx
      .update(authSessions)
      .set({ revokedAt: now, revokedReason: 'mfa_reset' })
      .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
  });
}

export async function issueMfaChallenge(
  db: Db,
  userId: string,
  now: Date = new Date(),
): Promise<string> {
  const token = newSessionToken();
  const expiresAt = new Date(now.getTime() + MFA_CHALLENGE_TTL_MS);
  await db.insert(authSessions).values({
    id: newId(),
    userId,
    tokenHash: hashSessionToken(token),
    purpose: 'mfa_challenge',
    createdAt: now,
    lastUsedAt: now,
    idleExpiresAt: expiresAt,
    absoluteExpiresAt: expiresAt,
  });
  return token;
}

export async function findMfaChallenge(
  db: Db,
  rawToken: string,
  now: Date = new Date(),
): Promise<{ id: string; userId: string } | null> {
  const rows = await db
    .select({ id: authSessions.id, userId: authSessions.userId })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.tokenHash, hashSessionToken(rawToken)),
        eq(authSessions.purpose, 'mfa_challenge'),
        isNull(authSessions.revokedAt),
        gt(authSessions.idleExpiresAt, now),
        gt(authSessions.absoluteExpiresAt, now),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function revokeMfaChallenge(
  db: Db,
  challengeSessionId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: 'mfa_completed' })
    .where(and(eq(authSessions.id, challengeSessionId), isNull(authSessions.revokedAt)));
}
