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

async function signedInClient(email: string, password: string) {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return client;
}

async function createMember(admin: ReturnType<typeof harness.newClient>): Promise<string> {
  const created = await admin.post('/api/ops/users', MEMBER);
  if (created.status !== 201) throw new Error('user creation failed');
  return ((await created.json()) as { user: { id: string } }).user.id;
}

describe('System Administrator password reset', () => {
  it('returns a random password once, revokes sessions and audits without the secret', async () => {
    const admin = await adminClient();
    const memberId = await createMember(admin);
    const member = await signedInClient(MEMBER.email, MEMBER.password);
    expect((await member.get('/api/auth/me')).status).toBe(200);

    const reset = await admin.post(`/api/ops/users/${memberId}/password-reset`, {});
    expect(reset.status).toBe(200);
    expect(reset.headers.get('cache-control')).toBe('no-store');
    const body = (await reset.json()) as { userId: string; password: string };
    expect(body.userId).toBe(memberId);
    expect(body.password).toHaveLength(20);
    expect(body.password).toMatch(/[A-Z]/);
    expect(body.password).toMatch(/[a-z]/);
    expect(body.password).toMatch(/[0-9]/);
    expect(body.password).not.toBe(MEMBER.password);

    // Every session the member had is gone.
    expect((await member.get('/api/auth/me')).status).toBe(401);
    // The old password no longer works; the returned one does.
    const oldLogin = harness.newClient();
    await oldLogin.primeCsrf();
    expect((await oldLogin.post('/api/auth/login', MEMBER)).status).toBe(401);
    const newLogin = harness.newClient();
    await newLogin.primeCsrf();
    expect(
      (await newLogin.post('/api/auth/login', { email: MEMBER.email, password: body.password })).status,
    ).toBe(200);

    const rows = await harness.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'user.password_reset'), eq(auditEvents.resourceId, memberId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorUserId).toBeTruthy();
    expect(JSON.stringify(rows[0])).not.toContain(body.password);
  });

  it('refuses self, non-admin, anonymous and unknown targets', async () => {
    const admin = await adminClient();
    const memberId = await createMember(admin);
    const member = await signedInClient(MEMBER.email, MEMBER.password);
    const adminMe = (await (await admin.get('/api/auth/me')).json()) as { user: { id: string } };

    const self = await admin.post(`/api/ops/users/${adminMe.user.id}/password-reset`, {});
    expect(self.status).toBe(409);
    const byMember = await member.post(`/api/ops/users/${adminMe.user.id}/password-reset`, {});
    expect(byMember.status).toBe(403);

    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    expect(
      (await anonymous.post(`/api/ops/users/${memberId}/password-reset`, {})).status,
    ).toBe(401);

    const unknown = await admin.post(
      `/api/ops/users/${crypto.randomUUID()}/password-reset`,
      {},
    );
    expect(unknown.status).toBe(404);
  });
});
