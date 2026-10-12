import { and, eq, isNull } from 'drizzle-orm';
import { AppError, EmailSchema, ErrorCode, PasswordSchema, normalizeEmail, type PasswordHasher } from '@voicenotes/domain';
import type { Db } from '@voicenotes/db';
import { authIdentities, authSessions, users } from '@voicenotes/db';

/** Resets a user's password and revokes every active session atomically. */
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
      .select({ identityId: authIdentities.id, userId: users.id })
      .from(users)
      .innerJoin(authIdentities, eq(authIdentities.userId, users.id))
      .where(and(eq(users.email, normalizeEmail(email)), eq(authIdentities.method, 'password')))
      .limit(1);
    const user = rows[0];
    if (!user) throw new AppError(ErrorCode.NotFound, 'User with that email was not found.');

    await tx
      .update(authIdentities)
      .set({ secretHash, updatedAt: now })
      .where(eq(authIdentities.id, user.identityId));
    await tx
      .update(authSessions)
      .set({ revokedAt: now, revokedReason: 'password_reset' })
      .where(and(eq(authSessions.userId, user.userId), isNull(authSessions.revokedAt)));
  });
}
