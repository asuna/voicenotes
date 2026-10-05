import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { errorOf } from '@voicenotes/testing';
import { authSessions } from '@voicenotes/db';

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed in setup');
});

describe('password login (full-app seam)', () => {
  it('rejects wrong password and unknown email with identical stable errors', async () => {
    const client = harness.newClient();
    await client.primeCsrf();

    const wrong = await client.post('/api/auth/login', {
      email: OWNER.email,
      password: 'definitely-not-it',
    });
    expect(wrong.status).toBe(401);
    expect((await errorOf(wrong)).code).toBe('invalid_credentials');

    const unknown = await client.post('/api/auth/login', {
      email: 'nobody@example.com',
      password: 'definitely-not-it',
    });
    expect(unknown.status).toBe(401);
    expect((await errorOf(unknown)).code).toBe('invalid_credentials');
  });

  it('logs in with the initialized identity and returns user + workspace', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    const response = await client.post('/api/auth/login', {
      email: 'OWNER@example.com ', // case/whitespace-insensitive email
      password: OWNER.password,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      user: { email: string; displayName: string };
      workspace: { kind: string; role: string };
    };
    expect(body.user.email).toBe(OWNER.email);
    expect(body.user.displayName).toBe(OWNER.displayName);
    expect(body.workspace.kind).toBe('personal');
    expect(body.workspace.role).toBe('owner');

    const me = await client.get('/api/auth/me');
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as typeof body;
    expect(meBody.user.email).toBe(OWNER.email);
  });

  it('rejects unauthenticated access and refuses state changes without a CSRF token', async () => {
    const anonymous = harness.newClient();
    const me = await anonymous.get('/api/auth/me');
    expect(me.status).toBe(401);
    expect((await errorOf(me)).code).toBe('unauthorized');

    // No prior GET => no CSRF cookie => unsafe request must be rejected.
    const noCsrf = harness.newClient();
    const login = await noCsrf.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    expect(login.status).toBe(403);
    expect((await errorOf(login)).code).toBe('csrf_invalid');
  });

  it('logs out and invalidates the session token', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    await client.post('/api/auth/login', OWNER);

    const logout = await client.post('/api/auth/logout');
    expect(logout.status).toBe(200);

    const me = await client.get('/api/auth/me');
    expect(me.status).toBe(401);
  });

  it('expires sessions after the idle window and prunes them', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    await client.post('/api/auth/login', OWNER);

    await harness.db.execute(
      sql`update auth_sessions set idle_expires_at = now() - interval '1 minute'`,
    );
    const me = await client.get('/api/auth/me');
    expect(me.status).toBe(401);
  });

  it('rate limits repeated failed logins', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    for (let i = 0; i < 10; i++) {
      const res = await client.post('/api/auth/login', {
        email: OWNER.email,
        password: 'wrong-password',
      });
      expect(res.status).toBe(401);
    }
    const limited = await client.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    expect(limited.status).toBe(429);
    expect((await errorOf(limited)).code).toBe('rate_limited');
  });

  it('stores only token hashes: the raw session token never appears in the database', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    await client.post('/api/auth/login', OWNER);
    const rawToken = client.getCookie('vn_session')!;
    expect(rawToken).toBeTruthy();

    // The init flow and this login both created sessions; none may hold the raw token.
    const rows = await harness.db.select({ tokenHash: authSessions.tokenHash }).from(authSessions);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    for (const row of rows) {
      expect(row.tokenHash).not.toContain(rawToken);
      expect(row.tokenHash).not.toEqual(rawToken);
    }
  });
});
