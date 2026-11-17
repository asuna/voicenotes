import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEvents } from '@voicenotes/db';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const MEMBER = {
  email: 'member@example.com',
  displayName: 'Member',
  password: 'member-password-1',
  locale: 'en' as const,
};
const NEW_PASSWORD = 'member-password-2';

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

async function adminClient(): Promise<ReturnType<typeof harness.newClient>> {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
  return client;
}

async function createMember(admin: ReturnType<typeof harness.newClient>): Promise<string> {
  const created = await admin.post('/api/ops/users', MEMBER);
  if (created.status !== 201) throw new Error('user creation failed');
  return ((await created.json()) as { user: { id: string } }).user.id;
}

async function signedInClient(email: string, password: string) {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return client;
}

describe('self-service password change', () => {
  it('keeps the current session, revokes other sessions, and audits without the secret', async () => {
    const admin = await adminClient();
    const memberId = await createMember(admin);
    const current = await signedInClient(MEMBER.email, MEMBER.password);
    const other = await signedInClient(MEMBER.email, MEMBER.password);
    expect((await other.get('/api/auth/me')).status).toBe(200);

    const changed = await current.put('/api/settings/password', {
      currentPassword: MEMBER.password,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(200);
    expect(changed.headers.get('cache-control')).toBe('no-store');

    // The session that made the change survives; the other device does not.
    expect((await current.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);

    // Old secret fails; new secret works.
    const oldLogin = harness.newClient();
    await oldLogin.primeCsrf();
    expect((await oldLogin.post('/api/auth/login', MEMBER)).status).toBe(401);
    const newLogin = harness.newClient();
    await newLogin.primeCsrf();
    expect(
      (await newLogin.post('/api/auth/login', { email: MEMBER.email, password: NEW_PASSWORD })).status,
    ).toBe(200);

    const rows = await harness.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'user.password_change'), eq(auditEvents.resourceId, memberId)));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(rows[0])).not.toContain(MEMBER.password);
  });

  it('rejects a wrong current password, a short secret, and reuse', async () => {
    const admin = await adminClient();
    await createMember(admin);
    const current = await signedInClient(MEMBER.email, MEMBER.password);

    const wrong = await current.put('/api/settings/password', {
      currentPassword: 'not-the-password',
      newPassword: NEW_PASSWORD,
    });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe(
      'invalid_credentials',
    );

    const short = await current.put('/api/settings/password', {
      currentPassword: MEMBER.password,
      newPassword: 'short',
    });
    expect(short.status).toBe(400);

    const same = await current.put('/api/settings/password', {
      currentPassword: MEMBER.password,
      newPassword: MEMBER.password,
    });
    expect(same.status).toBe(400);

    // Failed attempts do not end the current session.
    expect((await current.get('/api/auth/me')).status).toBe(200);

    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    expect(
      (
        await anonymous.put('/api/settings/password', {
          currentPassword: MEMBER.password,
          newPassword: NEW_PASSWORD,
        })
      ).status,
    ).toBe(401);
  });
});
