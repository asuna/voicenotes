import type { Db } from '@voicenotes/db';
import { authIdentities, instanceSettings, users } from '@voicenotes/db';
import {
  GOOGLE_OAUTH_SCOPE,
  newId,
  normalizeEmail,
  type GoogleOAuthErrorCode,
  type GoogleProfile,
} from '@voicenotes/domain';
import { and, eq } from 'drizzle-orm';
import type { CredentialCipher } from '../../lib/credential-crypto.js';
import type { Env } from '../../env.js';
import {
  isOpenRegistrationEnabled,
  issueBrowserSession,
  provisionUserFromGoogle,
  type AuthenticatedIdentity,
} from './instance.service.js';

/**
 * Google sign-in: configuration resolution, the authorization-code exchange, and
 * the account decision that follows a verified profile.
 *
 * Credentials come from two places. Environment variables are the deployment
 * default; a System Administrator can save a client id and secret in
 * `instance_settings`, and a saved value overrides the environment. A `null`
 * `google_oauth_enabled` means "on exactly when usable credentials resolve", so
 * an env-only deployment needs no database write at all.
 */

export interface GoogleOAuthEndpoints {
  authorize: string;
  token: string;
  userinfo: string;
}

/** Google's public endpoints; tests substitute a local fake. */
export const GOOGLE_OAUTH_ENDPOINTS: GoogleOAuthEndpoints = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
};

export interface GoogleOAuthConfig {
  /** Whether the login page should offer Google at all. */
  enabled: boolean;
  /** Where the effective credentials came from; `none` means not configured. */
  source: 'database' | 'environment' | 'none';
  clientId?: string;
  clientSecret?: string;
}

export interface GoogleOAuthSettings {
  config: GoogleOAuthConfig;
  /** The explicit administrator choice; `null` follows credential presence. */
  enabledOverride: boolean | null;
  /** Whether the environment alone could run the flow. */
  environmentConfigured: boolean;
}

/**
 * A failure the browser must see as a login-page message rather than a JSON
 * error: the callback can only redirect.
 */
export class GoogleOAuthFailure extends Error {
  constructor(readonly reason: GoogleOAuthErrorCode) {
    super(`Google sign-in failed: ${reason}`);
    this.name = 'GoogleOAuthFailure';
  }
}

interface GoogleOAuthRow {
  enabled: boolean | null;
  clientId: string | null;
  secretCiphertext: string | null;
}

async function readSettingsRow(db: Db): Promise<GoogleOAuthRow | null> {
  const rows = await db
    .select({
      enabled: instanceSettings.googleOAuthEnabled,
      clientId: instanceSettings.googleClientId,
      secretCiphertext: instanceSettings.googleClientSecretCiphertext,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, 1))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The database secret is decrypted defensively: a missing master key must not
 * make `/api/instance/status` fail and lock every user out of the login page. An
 * unreadable secret counts as absent, so the environment default applies.
 */
function decryptSecret(cipher: CredentialCipher, ciphertext: string | null): string | undefined {
  if (!ciphertext) return undefined;
  try {
    const secret = cipher.decrypt(ciphertext).trim();
    return secret || undefined;
  } catch {
    return undefined;
  }
}

export async function resolveGoogleOAuthSettings(
  db: Db,
  env: Env,
  cipher: CredentialCipher,
): Promise<GoogleOAuthSettings> {
  const row = await readSettingsRow(db);

  const databaseClientId = row?.clientId?.trim() || undefined;
  const databaseClientSecret = decryptSecret(cipher, row?.secretCiphertext ?? null);
  const environmentClientId = env.VN_GOOGLE_CLIENT_ID;
  const environmentClientSecret = env.VN_GOOGLE_CLIENT_SECRET;
  const environmentConfigured = Boolean(environmentClientId && environmentClientSecret);

  // A saved pair wins as a pair: mixing a database client id with an
  // environment secret would silently pair two different Google clients.
  const source: GoogleOAuthConfig['source'] =
    databaseClientId && databaseClientSecret ? 'database' : environmentConfigured ? 'environment' : 'none';
  const clientId = source === 'database' ? databaseClientId : environmentClientId;
  const clientSecret = source === 'database' ? databaseClientSecret : environmentClientSecret;

  const enabledOverride = row?.enabled ?? null;
  const enabled = (enabledOverride ?? true) && source !== 'none';

  return {
    config: { enabled, source, clientId, clientSecret },
    enabledOverride,
    environmentConfigured,
  };
}

export async function resolveGoogleOAuthConfig(
  db: Db,
  env: Env,
  cipher: CredentialCipher,
): Promise<GoogleOAuthConfig> {
  return (await resolveGoogleOAuthSettings(db, env, cipher)).config;
}

interface OriginRequest {
  protocol: string;
  host: string;
  headers?: Record<string, string | string[] | undefined>;
}

/** The first hop of a comma-separated forwarding header. */
function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(',')[0]?.trim() || undefined;
}

/**
 * The public origin the browser used. The API sits behind the web proxy, so its
 * own `Host` is the service name (`api:8080`); forwarding headers carry the
 * address the user actually typed. A forged value cannot leak tokens — Google
 * only redirects to the URI registered for the client — and an operator who
 * wants to pin it sets VN_GOOGLE_REDIRECT_URI.
 */
export function publicOrigin(request: OriginRequest): string {
  const host = firstHeaderValue(request.headers?.['x-forwarded-host']) ?? request.host;
  const protocol = firstHeaderValue(request.headers?.['x-forwarded-proto']) ?? request.protocol;
  return `${protocol}://${host}`;
}

/**
 * The redirect URI Google must have on file. An explicit environment value wins
 * because a proxy may rewrite the public origin; otherwise it is derived from
 * what the browser actually hit.
 */
export function googleRedirectUri(env: Env, request: OriginRequest): string {
  return env.VN_GOOGLE_REDIRECT_URI ?? `${publicOrigin(request)}/api/auth/google/callback`;
}

export function googleAuthorizeUrl(
  endpoints: GoogleOAuthEndpoints,
  input: { clientId: string; redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL(endpoints.authorize);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_OAUTH_SCOPE);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  // Let the user pick between a personal and a work account instead of the
  // browser silently reusing the last approved one.
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

interface GoogleUserInfo {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  given_name?: unknown;
}

/**
 * Exchanges the authorization code and reads the OpenID Connect userinfo. The
 * `id_token` is not parsed: the userinfo endpoint is authenticated by the access
 * token Google just issued, so no JWT verification library is needed.
 */
export async function fetchGoogleProfile(
  endpoints: GoogleOAuthEndpoints,
  fetchImpl: typeof fetch,
  input: { code: string; clientId: string; clientSecret: string; redirectUri: string; codeVerifier: string },
): Promise<GoogleProfile> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: input.codeVerifier,
  });

  let accessToken: string | undefined;
  try {
    const tokenResponse = await fetchImpl(endpoints.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
    });
    if (!tokenResponse.ok) throw new GoogleOAuthFailure('google_exchange_failed');
    const tokens = (await tokenResponse.json()) as { access_token?: unknown };
    if (typeof tokens.access_token !== 'string' || !tokens.access_token) {
      throw new GoogleOAuthFailure('google_exchange_failed');
    }
    accessToken = tokens.access_token;
  } catch (error) {
    if (error instanceof GoogleOAuthFailure) throw error;
    throw new GoogleOAuthFailure('google_exchange_failed');
  }

  let info: GoogleUserInfo;
  try {
    const infoResponse = await fetchImpl(endpoints.userinfo, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    if (!infoResponse.ok) throw new GoogleOAuthFailure('google_exchange_failed');
    info = (await infoResponse.json()) as GoogleUserInfo;
  } catch (error) {
    if (error instanceof GoogleOAuthFailure) throw error;
    throw new GoogleOAuthFailure('google_exchange_failed');
  }

  if (typeof info.sub !== 'string' || !info.sub) {
    throw new GoogleOAuthFailure('google_exchange_failed');
  }
  if (typeof info.email !== 'string' || !info.email) {
    throw new GoogleOAuthFailure('google_email_unverified');
  }
  // Google also reports the flag as the string "true" through some surfaces.
  const emailVerified = info.email_verified === true || info.email_verified === 'true';
  if (!emailVerified) {
    throw new GoogleOAuthFailure('google_email_unverified');
  }

  const displayName =
    (typeof info.name === 'string' && info.name.trim()) ||
    (typeof info.given_name === 'string' && info.given_name.trim()) ||
    normalizeEmail(info.email);

  return {
    subject: info.sub,
    email: normalizeEmail(info.email),
    emailVerified,
    displayName: displayName.slice(0, 80),
  };
}

export interface GoogleLoginResult {
  token: string;
  identity: AuthenticatedIdentity;
  /** True when this sign-in created the User and its Personal Workspace. */
  created: boolean;
}

interface IdentityRow {
  userId: string;
  email: string;
  displayName: string;
  locale: string;
  isSystemAdmin: boolean;
  disabledAt: Date | null;
}

const identityColumns = {
  userId: users.id,
  email: users.email,
  displayName: users.displayName,
  locale: users.locale,
  isSystemAdmin: users.isSystemAdmin,
  disabledAt: users.disabledAt,
} as const;

async function findGoogleIdentity(db: Db, subject: string): Promise<IdentityRow | null> {
  const rows = await db
    .select(identityColumns)
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(and(eq(authIdentities.method, 'google'), eq(authIdentities.identifier, subject)))
    .limit(1);
  return rows[0] ?? null;
}

async function findUserByEmail(db: Db, email: string): Promise<IdentityRow | null> {
  const rows = await db.select(identityColumns).from(users).where(eq(users.email, email)).limit(1);
  return rows[0] ?? null;
}
/**
 * Binds a Google subject to an existing User. On a conflict (a concurrent
 * callback linked the same subject) the existing row stands.
 */
async function linkGoogleIdentity(db: Db, userId: string, subject: string, now: Date): Promise<void> {
  await db
    .insert(authIdentities)
    .values({
      id: newId(),
      userId,
      method: 'google',
      identifier: subject,
      secretHash: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}

function toAuthenticatedIdentity(row: IdentityRow, sessionId: string): AuthenticatedIdentity {
  return {
    sessionId,
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      locale: row.locale as AuthenticatedIdentity['user']['locale'],
      isSystemAdmin: row.isSystemAdmin,
    },
  };
}

/**
 * Turns a verified Google profile into a session:
 *
 * 1. a known `sub` signs into its User (no email lookup, so a renamed address
 *    cannot detach the identity);
 * 2. an unknown `sub` with a verified address that already belongs to a User is
 *    linked to that User — the address is the same person;
 * 3. otherwise the User is created only when public registration is open.
 */
export async function loginWithGoogle(
  db: Db,
  profile: GoogleProfile,
  now: Date = new Date(),
): Promise<GoogleLoginResult> {
  const existing = await findGoogleIdentity(db, profile.subject);
  if (existing) {
    if (existing.disabledAt !== null) throw new GoogleOAuthFailure('google_account_disabled');
    const session = await issueBrowserSession(db, existing.userId, now);
    return { token: session.token, identity: toAuthenticatedIdentity(existing, session.sessionId), created: false };
  }

  const byEmail = await findUserByEmail(db, profile.email);
  if (byEmail) {
    if (byEmail.disabledAt !== null) throw new GoogleOAuthFailure('google_account_disabled');
    await linkGoogleIdentity(db, byEmail.userId, profile.subject, now);
    const session = await issueBrowserSession(db, byEmail.userId, now);
    return { token: session.token, identity: toAuthenticatedIdentity(byEmail, session.sessionId), created: false };
  }

  if (!(await isOpenRegistrationEnabled(db))) {
    throw new GoogleOAuthFailure('google_registration_disabled');
  }

  let created: { userId: string };
  try {
    created = await provisionUserFromGoogle(db, profile, now);
  } catch (error) {
    // Two callbacks for one new address can race on the unique indexes; the
    // winner created the identity and the User, so this one is a plain link.
    if (error instanceof GoogleOAuthFailure) throw error;
    const racedIdentity = await findGoogleIdentity(db, profile.subject);
    const racedUser = racedIdentity ?? (await findUserByEmail(db, profile.email));
    if (!racedUser) throw error;
    if (racedUser.disabledAt !== null) throw new GoogleOAuthFailure('google_account_disabled');
    if (!racedIdentity) await linkGoogleIdentity(db, racedUser.userId, profile.subject, now);
    const session = await issueBrowserSession(db, racedUser.userId, now);
    return { token: session.token, identity: toAuthenticatedIdentity(racedUser, session.sessionId), created: false };
  }

  const row = await findUserByEmail(db, profile.email);
  if (!row) throw new GoogleOAuthFailure('google_exchange_failed');
  const session = await issueBrowserSession(db, created.userId, now);
  return { token: session.token, identity: toAuthenticatedIdentity(row, session.sessionId), created: true };
}
