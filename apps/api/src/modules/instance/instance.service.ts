import type { Db } from '@voicenotes/db';
import {
  authIdentities,
  authSessions,
  instanceSettings,
  users,
  workspaces,
  workspaceMemberships,
} from '@voicenotes/db';
import {
  AppError,
  ErrorCode,
  hashSessionToken,
  isSessionLive,
  newId,
  newSessionExpiry,
  newSessionToken,
  refreshedIdleExpiry,
  type CurrentUser,
  type InstanceInitInput,
  type PasswordHasher,
} from '@voicenotes/domain';
import { and, eq, isNull } from 'drizzle-orm';

export interface InitResult {
  userId: string;
  workspaceId: string;
}

/** How a new User proves who they are; Provider identities carry no secret. */
type IdentitySeed =
  | { method: 'password'; identifier: string; secretHash: string }
  | { method: 'google'; identifier: string };

interface ProvisioningProfile {
  email: string;
  displayName: string;
  locale: InstanceInitInput['locale'];
}

async function createUserWithPersonalWorkspace(
  tx: Pick<Db, 'insert'>,
  input: ProvisioningProfile,
  identity: IdentitySeed,
  isSystemAdmin: boolean,
  now: Date,
): Promise<InitResult> {
  const userId = newId();
  await tx.insert(users).values({
    id: userId,
    email: input.email,
    displayName: input.displayName,
    locale: input.locale,
    isSystemAdmin,
    createdAt: now,
    updatedAt: now,
  });
  await tx.insert(authIdentities).values({
    id: newId(),
    userId,
    method: identity.method,
    identifier: identity.identifier,
    secretHash: identity.method === 'password' ? identity.secretHash : null,
    createdAt: now,
    updatedAt: now,
  });
  const workspaceId = newId();
  await tx.insert(workspaces).values({
    id: workspaceId,
    kind: 'personal',
    name: input.displayName,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  });
  await tx.insert(workspaceMemberships).values({
    id: newId(),
    workspaceId,
    userId,
    role: 'owner',
    createdAt: now,
  });
  return { userId, workspaceId };
}

/** Maps the unique-email violation an existing account produces to a stable error. */
function rethrowDuplicateEmail(error: unknown): never {
  let cause: unknown = error;
  while (typeof cause === 'object' && cause !== null) {
    if ('code' in cause && cause.code === '23505') {
      throw new AppError(ErrorCode.Conflict, 'A User with this email already exists.');
    }
    cause = 'cause' in cause ? cause.cause : null;
  }
  throw error;
}

/** Creates a User, password identity, Personal Workspace and owner Membership atomically. */
export async function provisionUser(
  db: Db,
  hasher: PasswordHasher,
  input: InstanceInitInput,
  now: Date = new Date(),
): Promise<InitResult> {
  const secretHash = await hasher.hash(input.password);
  try {
    return await db.transaction((tx) =>
      createUserWithPersonalWorkspace(
        tx,
        { email: input.email, displayName: input.displayName, locale: input.locale },
        { method: 'password', identifier: input.email, secretHash },
        false,
        now,
      ),
    );
  } catch (error) {
    rethrowDuplicateEmail(error);
  }
}
/**
 * Creates the User a first-time Google sign-in implies. The caller has already
 * established that the address is unclaimed and that registration is open.
 */
export async function provisionUserFromGoogle(
  db: Db,
  profile: { subject: string; email: string; displayName: string },
  now: Date = new Date(),
): Promise<InitResult> {
  try {
    return await db.transaction((tx) =>
      createUserWithPersonalWorkspace(
        tx,
        { email: profile.email, displayName: profile.displayName, locale: 'zh' },
        { method: 'google', identifier: profile.subject },
        false,
        now,
      ),
    );
  } catch (error) {
    rethrowDuplicateEmail(error);
  }
}
/**
 * One-time instance initialization. The singleton `instance_settings` row is
 * claimed first inside the transaction; a conflict rolls everything back so a
 * double init can never create partial or duplicate data.
 */
export async function initializeInstance(
  db: Db,
  hasher: PasswordHasher,
  input: InstanceInitInput,
  now: Date = new Date(),
): Promise<InitResult> {
  const secretHash = await hasher.hash(input.password);
  return db.transaction(async (tx) => {
    const claimed = await tx
      .insert(instanceSettings)
      .values({ id: 1, initializedAt: now })
      .onConflictDoNothing()
      .returning({ id: instanceSettings.id });
    if (claimed.length === 0) {
      throw new AppError(ErrorCode.InstanceAlreadyInitialized, 'Instance is already initialized.');
    }

    return createUserWithPersonalWorkspace(
      tx,
      { email: input.email, displayName: input.displayName, locale: input.locale },
      { method: 'password', identifier: input.email, secretHash },
      true,
      now,
    );
  });
}

export async function isInstanceInitialized(db: Db): Promise<boolean> {
  const rows = await db
    .select({ id: instanceSettings.id })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, 1))
    .limit(1);
  return rows.length > 0;
}

export async function isOpenRegistrationEnabled(db: Db): Promise<boolean> {
  const rows = await db
    .select({ enabled: instanceSettings.registrationEnabled })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, 1))
    .limit(1);
  return rows[0]?.enabled ?? false;
}

/**
 * The instance's provider-diagnostics switch. `null` means "follow
 * VN_DEBUG_PROVIDER", which keeps a deployment that enables diagnostics purely
 * through the environment working without saving anything.
 */
export async function instanceProviderDebugSetting(db: Db): Promise<boolean | null> {
  const rows = await db
    .select({ enabled: instanceSettings.providerDebugEnabled })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, 1))
    .limit(1);
  return rows[0]?.enabled ?? null;
}

export interface AuthenticatedIdentity {
  user: CurrentUser;
  sessionId: string;
}

/**
 * Writes the browser session row for a signed-in User. Both entry points —
 * password and Google — go through here so the cookie they set has identical
 * lifetime and storage rules.
 */
export async function issueBrowserSession(
  db: Pick<Db, 'insert'>,
  userId: string,
  now: Date,
): Promise<{ token: string; sessionId: string }> {
  const token = newSessionToken();
  const expiry = newSessionExpiry(now);
  const sessionId = newId();
  await db.insert(authSessions).values({
    id: sessionId,
    userId,
    tokenHash: hashSessionToken(token),
    purpose: 'browser',
    createdAt: now,
    lastUsedAt: now,
    idleExpiresAt: expiry.idleExpiresAt,
    absoluteExpiresAt: expiry.absoluteExpiresAt,
  });
  return { token, sessionId };
}

export async function loginWithPassword(
  db: Db,
  hasher: PasswordHasher,
  input: { email: string; password: string },
  now: Date = new Date(),
): Promise<{ token: string; identity: AuthenticatedIdentity }> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      locale: users.locale,
      isSystemAdmin: users.isSystemAdmin,
      disabledAt: users.disabledAt,
      secretHash: authIdentities.secretHash,
    })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(and(eq(authIdentities.method, 'password'), eq(authIdentities.identifier, input.email)))
    .limit(1);

  const row = rows[0];
  // Uniform failure for unknown email, wrong password, and disabled user.
  if (!row || row.disabledAt !== null || row.secretHash === null) {
    // Still burn hash time to keep timing uniform.
    await hasher.verify(
      '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$GFrbGCzM6KEMzsE13ccBsDamZyyNnANCw0jLmtY2NS4',
      input.password,
    ).catch(() => undefined);
    throw new AppError(ErrorCode.InvalidCredentials, 'Email or password is incorrect.');
  }

  const passwordOk = await hasher.verify(row.secretHash, input.password);
  if (!passwordOk) {
    throw new AppError(ErrorCode.InvalidCredentials, 'Email or password is incorrect.');
  }
  const { token, sessionId } = await issueBrowserSession(db, row.userId, now);

  return {
    token,
    identity: {
      sessionId,
      user: {
        id: row.userId,
        email: row.email,
        displayName: row.displayName,
        locale: row.locale as CurrentUser['locale'],
        isSystemAdmin: row.isSystemAdmin,
      },
    },
  };
}

/** Resolves a raw cookie token to a live session, rolling expiry forward. */
export async function resolveSession(
  db: Db,
  rawToken: string | undefined,
  now: Date = new Date(),
): Promise<AuthenticatedIdentity | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);

  const rows = await db
    .select({
      sessionId: authSessions.id,
      idleExpiresAt: authSessions.idleExpiresAt,
      absoluteExpiresAt: authSessions.absoluteExpiresAt,
      revokedAt: authSessions.revokedAt,
      lastUsedAt: authSessions.lastUsedAt,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      locale: users.locale,
      isSystemAdmin: users.isSystemAdmin,
      disabledAt: users.disabledAt,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(eq(authSessions.tokenHash, tokenHash))
    .limit(1);

  const row = rows[0];
  if (!row || row.disabledAt !== null) return null;
  if (!isSessionLive({ revokedAt: row.revokedAt, idleExpiresAt: row.idleExpiresAt, absoluteExpiresAt: row.absoluteExpiresAt }, now)) {
    return null;
  }

  // Throttled rolling refresh: rewrite at most once per hour of activity.
  if (now.getTime() - row.lastUsedAt.getTime() > 60 * 60 * 1000) {
    await db
      .update(authSessions)
      .set({
        lastUsedAt: now,
        idleExpiresAt: refreshedIdleExpiry(
          { idleExpiresAt: row.idleExpiresAt, absoluteExpiresAt: row.absoluteExpiresAt },
          now,
        ),
      })
      .where(eq(authSessions.id, row.sessionId));
  }

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      locale: row.locale as CurrentUser['locale'],
      isSystemAdmin: row.isSystemAdmin,
    },
  };
}

export async function revokeSession(db: Db, sessionId: string, reason: string): Promise<void> {
  const now = new Date();
  await db
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: reason })
    .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
}
