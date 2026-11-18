import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { authIdentities, instanceSettings, users, workspaces } from '@voicenotes/db';
import {
  GOOGLE_OAUTH_STATE_COOKIE,
  GOOGLE_OAUTH_VERIFIER_COOKIE,
  SESSION_COOKIE,
} from '@voicenotes/domain';
import { errorOf, type ApiClient } from '@voicenotes/testing';
import { loadEnv } from '@voicenotes/api';
import { startApiHarness, type ApiHarness } from './harness.js';
import { resolveGoogleOAuthConfig } from '../src/modules/instance/google-oauth.service.js';

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };
const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const CLIENT_SECRET = 'test-client-secret';

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  harness.mockGoogle.profile = {
    sub: 'google-subject-1',
    email: 'google-user@example.com',
    email_verified: true,
    name: 'Google User',
  };
  harness.mockGoogle.acceptedCode = 'good-code';
  harness.mockGoogle.failTokenExchange = false;
});

async function signedInOwner(): Promise<ApiClient> {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('instance init failed in setup');
  return client;
}

async function saveCredentials(admin: ApiClient): Promise<void> {
  const response = await admin.put('/api/ops/google-oauth', {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
  });
  expect(response.status).toBe(200);
}

/** Drives `/start` and returns the state + PKCE pair the browser would carry. */
async function startFlow(client: ApiClient, headers?: Record<string, string>) {
  const response = await client.get('/api/auth/google/start', headers);
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get('location') ?? '');
  return { location, state: location.searchParams.get('state') ?? '' };
}

function callback(client: ApiClient, state: string, code = 'good-code', headers?: Record<string, string>) {
  return client.get(
    `/api/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
    headers,
  );
}

async function errorRedirect(response: Response): Promise<string | null> {
  expect(response.status).toBe(302);
  const location = response.headers.get('location') ?? '';
  return new URL(location, 'http://localhost').searchParams.get('error');
}

async function countGoogleIdentities(): Promise<number> {
  const rows = await harness.db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(eq(authIdentities.method, 'google'));
  return rows.length;
}

describe('Google sign-in configuration', () => {
  it('stays off until credentials exist, and /start says so', async () => {
    await signedInOwner();

    const status = await harness.newClient().get('/api/instance/status');
    expect(await status.json()).toMatchObject({ googleOAuthEnabled: false });

    const anonymous = harness.newClient();
    const response = await anonymous.get('/api/auth/google/start');
    expect(await errorRedirect(response)).toBe('google_not_configured');
  });

  it('stores the secret encrypted and never reads it back', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);

    const read = await admin.get('/api/ops/google-oauth');
    expect(read.status).toBe(200);
    const body = (await read.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      enabled: true,
      source: 'database',
      clientId: CLIENT_ID,
      hasClientSecret: true,
      enabledOverride: null,
    });
    expect(JSON.stringify(body)).not.toContain(CLIENT_SECRET);
    expect(typeof body.redirectUri).toBe('string');

    const [row] = await harness.db
      .select({ ciphertext: instanceSettings.googleClientSecretCiphertext })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, 1));
    expect(row?.ciphertext).toMatch(/^v\d+\./);
    expect(row?.ciphertext).not.toContain(CLIENT_SECRET);
  });

  it('redirects to Google with PKCE and the request-derived redirect URI', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);

    const browser = harness.newClient();
    const { location } = await startFlow(browser);

    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe('openid email profile');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('prompt')).toBe('select_account');
    expect(location.searchParams.get('redirect_uri')).toBe(`${harness.baseUrl}/api/auth/google/callback`);
    expect(location.searchParams.get('code_challenge')?.length).toBeGreaterThan(20);
    expect(browser.getCookie(GOOGLE_OAUTH_STATE_COOKIE)).toBe(location.searchParams.get('state'));
    expect(browser.getCookie(GOOGLE_OAUTH_VERIFIER_COOKIE)).toBeTruthy();
  });

  it('reports the public origin, not the internal service address', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    const forwarded = { 'x-forwarded-host': 'notes.example.com', 'x-forwarded-proto': 'https' };

    const browser = harness.newClient();
    const { location } = await startFlow(browser, forwarded);
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://notes.example.com/api/auth/google/callback',
    );

    const ops = await admin.get('/api/ops/google-oauth', forwarded);
    expect(await ops.json()).toMatchObject({
      redirectUri: 'https://notes.example.com/api/auth/google/callback',
    });

    // A chain of proxies reports hops comma-separated; the first is the browser's.
    const chained = harness.newClient();
    const chainedStart = await startFlow(chained, {
      'x-forwarded-host': 'notes.example.com, web:3000',
      'x-forwarded-proto': 'https, http',
    });
    expect(chainedStart.location.searchParams.get('redirect_uri')).toBe(
      'https://notes.example.com/api/auth/google/callback',
    );
  });

  it('honours an explicit off switch and clearing the saved pair', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);

    const off = await admin.put('/api/ops/google-oauth', { enabled: false });
    expect(off.status).toBe(200);
    const status = await admin.get('/api/instance/status');
    expect(await status.json()).toMatchObject({ googleOAuthEnabled: false });

    const clear = await admin.put('/api/ops/google-oauth', { enabled: null, clientId: '', clientSecret: '' });
    expect(clear.status).toBe(200);
    expect(await clear.json()).toMatchObject({ enabled: false, source: 'none', hasClientSecret: false });
  });

  it('falls back to environment credentials until a pair is saved', async () => {
    const admin = await signedInOwner();
    const env = loadEnv({
      DATABASE_URL: harness.env.DATABASE_URL,
      REDIS_URL: harness.env.REDIS_URL,
      VN_GOOGLE_CLIENT_ID: 'env-client-id',
      VN_GOOGLE_CLIENT_SECRET: 'env-client-secret',
    });

    const fromEnv = await resolveGoogleOAuthConfig(harness.db, env, harness.cipher);
    expect(fromEnv).toMatchObject({
      enabled: true,
      source: 'environment',
      clientId: 'env-client-id',
      clientSecret: 'env-client-secret',
    });

    await saveCredentials(admin);
    const overridden = await resolveGoogleOAuthConfig(harness.db, env, harness.cipher);
    expect(overridden).toMatchObject({ enabled: true, source: 'database', clientId: CLIENT_ID });

    await admin.put('/api/ops/google-oauth', { enabled: null, clientId: '', clientSecret: '' });
    const restored = await resolveGoogleOAuthConfig(harness.db, env, harness.cipher);
    expect(restored).toMatchObject({ enabled: true, source: 'environment', clientId: 'env-client-id' });
  });
});

describe('Google sign-in', () => {
  it('signs in an existing User by linking the verified address', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    harness.mockGoogle.profile = {
      sub: 'google-owner-sub',
      email: 'Owner@Example.com',
      email_verified: true,
      name: 'Owner',
    };

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    const response = await callback(browser, state);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/home');
    expect(browser.getCookie(SESSION_COOKIE)).toBeTruthy();

    const me = (await browser.get('/api/auth/me').then((res) => res.json())) as {
      user: { email: string };
      workspaces: unknown[];
    };
    expect(me.user.email).toBe('owner@example.com');
    expect(me.workspaces).toHaveLength(1);

    const identities = await harness.db
      .select({ identifier: authIdentities.identifier, secretHash: authIdentities.secretHash })
      .from(authIdentities)
      .where(eq(authIdentities.method, 'google'));
    expect(identities).toEqual([{ identifier: 'google-owner-sub', secretHash: null }]);

    // A second sign-in reuses the identity instead of adding another.
    const again = harness.newClient();
    const secondStart = await startFlow(again);
    expect((await callback(again, secondStart.state)).status).toBe(302);
    expect(await countGoogleIdentities()).toBe(1);
  });

  it('refuses an unknown address while public registration is closed', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    const response = await callback(browser, state);

    expect(await errorRedirect(response)).toBe('google_registration_disabled');
    expect(browser.getCookie(SESSION_COOKIE)).toBeUndefined();
    const rows = await harness.db.select({ id: users.id }).from(users);
    expect(rows).toHaveLength(1);
  });

  it('creates the User and Personal Workspace when registration is open', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    await admin.put('/api/ops/registration', { enabled: true });

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    const response = await callback(browser, state);
    expect(response.headers.get('location')).toBe('/home');

    const me = (await browser.get('/api/auth/me').then((res) => res.json())) as {
      user: { email: string; displayName: string; isSystemAdmin: boolean };
      workspace: { kind: string; role: string };
    };
    expect(me.user).toMatchObject({
      email: 'google-user@example.com',
      displayName: 'Google User',
      isSystemAdmin: false,
    });
    expect(me.workspace).toMatchObject({ kind: 'personal', role: 'owner' });

    const created = await harness.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, 'google-user@example.com'));
    expect(created).toHaveLength(1);
    const owned = await harness.db
      .select({ kind: workspaces.kind })
      .from(workspaces)
      .innerJoin(users, eq(users.id, workspaces.createdBy))
      .where(eq(users.email, 'google-user@example.com'));
    expect(owned).toEqual([{ kind: 'personal' }]);
  });

  it('refuses an unverified Google address', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    await admin.put('/api/ops/registration', { enabled: true });
    harness.mockGoogle.profile = {
      sub: 'google-unverified',
      email: 'unverified@example.com',
      email_verified: false,
      name: 'Unverified',
    };

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    expect(await errorRedirect(await callback(browser, state))).toBe('google_email_unverified');
    expect(await countGoogleIdentities()).toBe(0);
  });

  it('refuses an address whose User is disabled', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    const created = await admin.post('/api/ops/users', {
      email: 'google-user@example.com',
      displayName: 'Google User',
      password: 'another-correct-password',
      locale: 'zh',
    });
    expect(created.status).toBe(201);
    const { user } = (await created.json()) as { user: { id: string } };
    expect((await admin.put(`/api/ops/users/${user.id}/disabled`, { disabled: true })).status).toBe(200);

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    expect(await errorRedirect(await callback(browser, state))).toBe('google_account_disabled');
    expect(await countGoogleIdentities()).toBe(0);
  });

  it('refuses a mismatched state without touching accounts', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);

    const browser = harness.newClient();
    await startFlow(browser);
    expect(await errorRedirect(await callback(browser, 'not-the-state'))).toBe('google_state_invalid');
    expect(browser.getCookie(GOOGLE_OAUTH_STATE_COOKIE)).toBeUndefined();

    const fresh = harness.newClient();
    expect(await errorRedirect(await callback(fresh, 'anything'))).toBe('google_state_invalid');
  });

  it('reports a failed code exchange instead of authenticating', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    harness.mockGoogle.failTokenExchange = true;

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    expect(await errorRedirect(await callback(browser, state))).toBe('google_exchange_failed');
    expect(browser.getCookie(SESSION_COOKIE)).toBeUndefined();
  });

  it('sends the PKCE verifier and client credentials to the token endpoint', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    harness.mockGoogle.profile = { ...harness.mockGoogle.profile, email: OWNER.email };

    const browser = harness.newClient();
    const forwarded = { 'x-forwarded-host': 'notes.example.com', 'x-forwarded-proto': 'https' };
    const { state } = await startFlow(browser, forwarded);
    await callback(browser, state, 'good-code', forwarded);

    const form = harness.mockGoogle.lastTokenRequest;
    expect(form?.get('code')).toBe('good-code');
    expect(form?.get('client_id')).toBe(CLIENT_ID);
    expect(form?.get('client_secret')).toBe(CLIENT_SECRET);
    expect(form?.get('grant_type')).toBe('authorization_code');
    expect(form?.get('redirect_uri')).toBe('https://notes.example.com/api/auth/google/callback');
    expect((form?.get('code_verifier') ?? '').length).toBeGreaterThan(20);
  });

  it('keeps the password door closed for a Google-only account', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    await admin.put('/api/ops/registration', { enabled: true });

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    await callback(browser, state);

    const passwordClient = harness.newClient();
    await passwordClient.primeCsrf();
    const passwordLogin = await passwordClient.post('/api/auth/login', {
      email: 'google-user@example.com',
      password: 'guessed-password',
    });
    expect(passwordLogin.status).toBe(401);
    expect((await errorOf(passwordLogin)).code).toBe('invalid_credentials');

    // And no password identity exists to change.
    const identities = await harness.db
      .select({ method: authIdentities.method })
      .from(authIdentities)
      .where(and(eq(authIdentities.method, 'password'), eq(authIdentities.identifier, 'google-user@example.com')));
    expect(identities).toHaveLength(0);
  });

  it('lets an Administrator install a password on a Google-only account', async () => {
    const admin = await signedInOwner();
    await saveCredentials(admin);
    await admin.put('/api/ops/registration', { enabled: true });

    const browser = harness.newClient();
    const { state } = await startFlow(browser);
    await callback(browser, state);
    const me = (await browser.get('/api/auth/me').then((res) => res.json())) as { user: { id: string } };

    const reset = await admin.post(`/api/ops/users/${me.user.id}/password-reset`, {});
    expect(reset.status).toBe(200);
    const { password } = (await reset.json()) as { password: string };
    expect(typeof password).toBe('string');

    // The reset installs the missing identity, so the password door opens.
    const passwordClient = harness.newClient();
    await passwordClient.primeCsrf();
    const login = await passwordClient.post('/api/auth/login', {
      email: 'google-user@example.com',
      password,
    });
    expect(login.status).toBe(200);
    const identities = await harness.db
      .select({ method: authIdentities.method })
      .from(authIdentities)
      .where(and(eq(authIdentities.method, 'password'), eq(authIdentities.identifier, 'google-user@example.com')));
    expect(identities).toHaveLength(1);
  });
});
