import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { apiTokens, auditEvents } from '@voicenotes/db';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const MEMBER = {
  email: 'member@example.com',
  displayName: 'Member',
  password: 'member-password-1',
  locale: 'en' as const,
};

interface TokenPayload {
  secret: string;
  apiToken: {
    id: string;
    name: string;
    prefix: string;
    scope: string;
    createdAt: string;
    lastUsedAt: string | null;
    expiresAt: string | null;
  };
}

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

type Client = ReturnType<ApiHarness['newClient']>;

async function adminClient(): Promise<Client> {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
  return client;
}

async function signedInClient(email: string, password: string): Promise<Client> {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return client;
}

async function createToken(
  session: Client,
  body: { name: string; scope: 'read' | 'full'; expiresAt?: string },
): Promise<TokenPayload> {
  const response = await session.post('/api/settings/api-tokens', body);
  if (response.status !== 201) throw new Error(`token creation failed (${response.status})`);
  return (await response.json()) as TokenPayload;
}

const auth = (secret: string) => ({ authorization: `Bearer ${secret}` });

describe('personal API tokens', () => {
  it('creates a token once, then authenticates Bearer calls without a CSRF header', async () => {
    const admin = await adminClient();
    const created = await createToken(admin, { name: 'CI pipeline', scope: 'full' });

    expect(created.secret.startsWith('vn_')).toBe(true);
    expect(created.apiToken.prefix.length).toBeLessThan(created.secret.length);
    expect(created.secret.startsWith(created.apiToken.prefix)).toBe(true);
    expect(created.apiToken).toMatchObject({ name: 'CI pipeline', scope: 'full', expiresAt: null });
    expect(JSON.stringify(created.apiToken)).not.toContain(created.secret);

    // Unknown secrets are rejected, and the header is authoritative: it never
    // falls back to a session cookie.
    const anonymous = harness.newClient();
    expect((await anonymous.get('/api/sessions', auth('vn_not-a-real-token'))).status).toBe(401);

    const token = harness.newClient();
    const me = await token.get('/api/auth/me', auth(created.secret));
    expect(me.status).toBe(200);
    expect((await me.json()) as { user: { email: string } }).toMatchObject({
      user: { email: ADMIN.email },
    });

    // A state change with no cookies and no CSRF token: the Bearer header is
    // enough, because a browser can never attach it cross-site.
    const write = await token.put('/api/workspace/hotwords', { hotwords: '术语' }, auth(created.secret));
    expect(write.status).toBe(200);

    // Listing never exposes the secret, and use is recorded.
    const list = await admin.get('/api/settings/api-tokens');
    expect(list.status).toBe(200);
    const body = (await list.json()) as { tokens: Array<{ id: string; prefix: string; lastUsedAt: string | null }> };
    expect(body.tokens).toHaveLength(1);
    expect(body.tokens[0]).toMatchObject({ id: created.apiToken.id, prefix: created.apiToken.prefix });
    expect(body.tokens[0]!.lastUsedAt).not.toBeNull();

    const audits = await harness.db.select().from(auditEvents).where(eq(auditEvents.action, 'api_token.create'));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.summary).toBe('CI pipeline');
    expect(JSON.stringify(audits)).not.toContain(created.secret);
  });

  it('refuses writes to a read-only token but listens to its reads', async () => {
    const admin = await adminClient();
    const created = await createToken(admin, { name: 'Dashboards', scope: 'read' });

    const token = harness.newClient();
    expect((await token.get('/api/sessions', auth(created.secret))).status).toBe(200);
    const write = await token.put('/api/workspace/hotwords', { hotwords: 'x' }, auth(created.secret));
    expect(write.status).toBe(403);
    expect((await write.json()) as { error: { code: string } }).toMatchObject({
      error: { code: 'forbidden' },
    });
  });

  it('rotates the secret in place and invalidates the previous one immediately', async () => {
    const admin = await adminClient();
    const created = await createToken(admin, { name: 'Backup', scope: 'full' });

    const rotated = await admin.post(`/api/settings/api-tokens/${created.apiToken.id}/rotate`, {});
    expect(rotated.status).toBe(200);
    const next = (await rotated.json()) as TokenPayload;
    expect(next.apiToken.id).toBe(created.apiToken.id);
    expect(next.apiToken.name).toBe('Backup');
    expect(next.apiToken.scope).toBe('full');
    expect(next.secret).not.toBe(created.secret);
    expect(next.apiToken.prefix).not.toBe(created.apiToken.prefix);

    const stale = harness.newClient();
    expect((await stale.get('/api/sessions', auth(created.secret))).status).toBe(401);
    const fresh = harness.newClient();
    expect((await fresh.get('/api/sessions', auth(next.secret))).status).toBe(200);

    const list = (await (await admin.get('/api/settings/api-tokens')).json()) as {
      tokens: Array<{ id: string; prefix: string }>;
    };
    expect(list.tokens).toHaveLength(1);
    expect(list.tokens[0]!.prefix).toBe(next.apiToken.prefix);
  });

  it('stops accepting a token once revoked or expired', async () => {
    const admin = await adminClient();
    const revoked = await createToken(admin, { name: 'Old laptop', scope: 'full' });
    const expired = await createToken(admin, { name: 'Trial', scope: 'full' });

    const del = await admin.delete(`/api/settings/api-tokens/${revoked.apiToken.id}`);
    expect(del.status).toBe(204);

    await harness.db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(apiTokens.id, expired.apiToken.id));

    for (const secret of [revoked.secret, expired.secret]) {
      const anonymous = harness.newClient();
      expect((await anonymous.get('/api/sessions', auth(secret))).status).toBe(401);
    }

    // Revoked and expired rows are gone from the list, and both are gone for good.
    const list = (await (await admin.get('/api/settings/api-tokens')).json()) as { tokens: unknown[] };
    expect(list.tokens).toHaveLength(0);
    expect((await admin.delete(`/api/settings/api-tokens/${revoked.apiToken.id}`)).status).toBe(404);
  });

  it('keeps token management on a browser session', async () => {
    const admin = await adminClient();
    const created = await createToken(admin, { name: 'Automation', scope: 'full' });

    const token = harness.newClient();
    expect((await token.post('/api/settings/api-tokens', { name: 'x', scope: 'full' }, auth(created.secret))).status).toBe(403);
    expect(
      (await token.post(`/api/settings/api-tokens/${created.apiToken.id}/rotate`, {}, auth(created.secret))).status,
    ).toBe(403);
    expect((await token.delete(`/api/settings/api-tokens/${created.apiToken.id}`, auth(created.secret))).status).toBe(403);

    // Another user's token is invisible: no leaking whether the id exists.
    const memberId = (
      (await (await admin.post('/api/ops/users', MEMBER)).json()) as { user: { id: string } }
    ).user.id;
    expect(memberId).toBeTruthy();
    const member = await signedInClient(MEMBER.email, MEMBER.password);
    const memberToken = await createToken(member, { name: 'Member token', scope: 'read' });
    expect((await admin.delete(`/api/settings/api-tokens/${memberToken.apiToken.id}`)).status).toBe(404);
    expect(
      (await admin.post(`/api/settings/api-tokens/${memberToken.apiToken.id}/rotate`, {})).status,
    ).toBe(404);
  });

  it('rejects an expiry that is not in the future', async () => {
    const admin = await adminClient();
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const response = await admin.post('/api/settings/api-tokens', {
      name: 'Past',
      scope: 'full',
      expiresAt: past,
    });
    expect(response.status).toBe(400);
    expect((await response.json()) as { error: { code: string } }).toMatchObject({
      error: { code: 'validation_error' },
    });
  });

  it('accepts an expiry and reports it on the token', async () => {
    const admin = await adminClient();
    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const created = await createToken(admin, { name: 'Week', scope: 'full', expiresAt: future });
    expect(created.apiToken.expiresAt).toBe(future);

    // Rotation keeps the expiry unless a new one is supplied.
    const rotated = (await (
      await admin.post(`/api/settings/api-tokens/${created.apiToken.id}/rotate`, {})
    ).json()) as TokenPayload;
    expect(rotated.apiToken.expiresAt).toBe(future);
    const cleared = (await (
      await admin.post(`/api/settings/api-tokens/${created.apiToken.id}/rotate`, { expiresAt: null })
    ).json()) as TokenPayload;
    expect(cleared.apiToken.expiresAt).toBeNull();
  });
});
