import { and, eq, isNull, ne } from 'drizzle-orm';
import {
  AppError,
  EmailSchema,
  ErrorCode,
  PasswordSchema,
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
  secretHash: string,
  now: Date,
): Promise<void> {
  const identity = await tx
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), eq(authIdentities.method, 'password')))
    .limit(1);
  if (!identity[0]) {
    throw new AppError(ErrorCode.Conflict, 'This User has no password identity.');
  }
  await tx
    .update(authIdentities)
    .set({ secretHash, updatedAt: now })
    .where(eq(authIdentities.id, identity[0].id));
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
      .select({ userId: users.id })
      .from(users)
      .innerJoin(authIdentities, eq(authIdentities.userId, users.id))
      .where(and(eq(users.email, normalizeEmail(email)), eq(authIdentities.method, 'password')))
      .limit(1);
    const user = rows[0];
    if (!user) throw new AppError(ErrorCode.NotFound, 'User with that email was not found.');
    await installPassword(tx, user.userId, secretHash, now);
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
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!rows[0]) throw new AppError(ErrorCode.NotFound, 'User not found.');
    await installPassword(tx, userId, secretHash, now);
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
  if (!identity) {
    throw new AppError(ErrorCode.Conflict, 'This User has no password identity.');
  }
  if (!(await hasher.verify(identity.secretHash, currentPassword))) {
    throw new AppError(ErrorCode.InvalidCredentials, 'Current password is incorrect.');
  }
  const secretHash = await hasher.hash(nextPassword);

  await db.transaction(async (tx) => {
    // Compare-and-swap on the old hash: a concurrent change wins cleanly.
    const updated = await tx
      .update(authIdentities)
      .set({ secretHash, updatedAt: now })
      .where(and(eq(authIdentities.id, identity.id), eq(authIdentities.secretHash, identity.secretHash)))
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
