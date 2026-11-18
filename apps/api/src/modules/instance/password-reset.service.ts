import { and, eq, isNull, ne } from 'drizzle-orm';
import {
  AppError,
  EmailSchema,
  ErrorCode,
  PasswordSchema,
  newId,
  normalizeEmail,
  type PasswordHasher,
} from '@voicenotes/domain';
import type { Db } from '@voicenotes/db';
import { authIdentities, authSessions, users } from '@voicenotes/db';

/**
 * Installs the new secret and revokes every active session in the caller's
 * transaction. Shared by the CLI (email lookup) and the System Administrator
 * reset (id lookup) so both paths have identical session semantics.
 */
async function installPassword(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  userId: string,
  email: string,
  secretHash: string,
  now: Date,
): Promise<void> {
  const identity = await tx
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.method, 'password')))
    .limit(1);
  if (identity[0]) {
    await tx
      .update(authIdentities)
      .set({ secretHash, updatedAt: now })
      .where(eq(authIdentities.id, identity[0].id));
  } else {
    // A User created through Google has no password yet; a reset is how one is
    // installed, so the identity is created rather than refused.
    await tx.insert(authIdentities).values({
      id: newId(),
      userId,
      method: 'password',
      identifier: email,
      secretHash,
      createdAt: now,
      updatedAt: now,
    });
  }
  await tx
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: 'password_reset' })
    .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
}

/** CLI reset: looks the User up by email. */
export async function resetUserPassword(
  db: Db,
  hasher: PasswordHasher,
  rawEmail: string,
  password: string,
  now: Date = new Date(),
): Promise<void> {
  const email = EmailSchema.parse(rawEmail);
  const newPassword = PasswordSchema.parse(password);
  const secretHash = await hasher.hash(newPassword);

  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ userId: users.id, email: users.email })
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1);
    const user = rows[0];
    if (!user) throw new AppError(ErrorCode.NotFound, 'User with that email was not found.');
    await installPassword(tx, user.userId, user.email, secretHash, now);
  });
}

/** System Administrator reset: the route already resolved the User id. */
export async function resetUserPasswordById(
  db: Db,
  hasher: PasswordHasher,
  userId: string,
  password: string,
  now: Date = new Date(),
): Promise<void> {
  const newPassword = PasswordSchema.parse(password);
  const secretHash = await hasher.hash(newPassword);

  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const user = rows[0];
    if (!user) throw new AppError(ErrorCode.NotFound, 'User not found.');
    await installPassword(tx, user.id, user.email, secretHash, now);
  });
}

/**
 * Self-service change: verify the current secret, swap the hash, and revoke
 * every other session. The session that performed the change stays signed in.
 */
export async function changeOwnPassword(
  db: Db,
  hasher: PasswordHasher,
  userId: string,
  currentSessionId: string | null,
  currentPassword: string,
  newPassword: string,
  now: Date = new Date(),
): Promise<void> {
  const nextPassword = PasswordSchema.parse(newPassword);
  if (nextPassword === currentPassword) {
    throw new AppError(
      ErrorCode.ValidationError,
      'The new password must differ from the current password.',
    );
  }

  const rows = await db
    .select({ id: authIdentities.id, secretHash: authIdentities.secretHash })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.method, 'password')))
    .limit(1);
  const identity = rows[0];
  // Google-only Users have no password identity until they set one.
  if (!identity || identity.secretHash === null) {
    throw new AppError(ErrorCode.Conflict, 'This User has no password identity.');
  }
  const currentHash = identity.secretHash;
  if (!(await hasher.verify(currentHash, currentPassword))) {
    throw new AppError(ErrorCode.InvalidCredentials, 'Current password is incorrect.');
  }
  const secretHash = await hasher.hash(nextPassword);

  await db.transaction(async (tx) => {
    // Compare-and-swap on the old hash: a concurrent change wins cleanly.
    const updated = await tx
      .update(authIdentities)
      .set({ secretHash, updatedAt: now })
      .where(and(eq(authIdentities.id, identity.id), eq(authIdentities.secretHash, currentHash)))
      .returning({ id: authIdentities.id });
    if (!updated[0]) {
      throw new AppError(ErrorCode.Conflict, 'Password changed concurrently; try again.');
    }
    const activeElsewhere = currentSessionId
      ? and(
          eq(authSessions.userId, userId),
          ne(authSessions.id, currentSessionId),
          isNull(authSessions.revokedAt),
        )
      : and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt));
    await tx
      .update(authSessions)
      .set({ revokedAt: now, revokedReason: 'password_change' })
      .where(activeElsewhere);
  });
}
