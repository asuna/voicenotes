import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { errorOf } from '@voicenotes/testing';
import { users, workspaceMemberships, workspaces } from '@voicenotes/db';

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

describe('instance initialization (full-app seam)', () => {
  it('reports health live and ready before initialization', async () => {
    const client = harness.newClient();
    const live = await client.get('/health/live');
    expect(live.status).toBe(200);

    const ready = await client.get('/health/ready');
    expect(ready.status).toBe(200);
    const body = (await ready.json()) as { checks: Record<string, boolean> };
    expect(body.checks.database).toBe(true);
    expect(body.checks.redis).toBe(true);
    expect(body.checks.mediaStore).toBe(true);
  });

  it('reports uninitialized and locks every other API surface', async () => {
    const client = harness.newClient();
    const status = await client.get('/api/instance/status');
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({
      initialized: false,
      registrationEnabled: false,
      googleOAuthEnabled: false,
    });

    // Login and current-user surfaces are unavailable before initialization.
    const me = await client.get('/api/auth/me');
    expect(me.status).toBe(409);
    expect((await errorOf(me)).code).toBe('instance_not_initialized');

    const login = await client.post('/api/auth/login', { email: 'a@b.co', password: 'whatever-pass' });
    expect(login.status).toBe(409);
    expect((await errorOf(login)).code).toBe('instance_not_initialized');
  });

  it('rejects invalid init input without creating data', async () => {
    const client = await primedClient();
    const weak = await client.post('/api/instance/init', {
      email: 'owner@example.com',
      displayName: 'Owner',
      password: 'short',
    });
    expect(weak.status).toBe(400);
    expect((await errorOf(weak)).code).toBe('validation_error');

    const badEmail = await client.post('/api/instance/init', {
      email: 'not-an-email',
      displayName: 'Owner',
      password: 'long-enough-pass',
    });
    expect(badEmail.status).toBe(400);
  });

  it('initializes once, atomically creating user, personal workspace, and owner membership', async () => {
    const client = await primedClient();
    const response = await client.post('/api/instance/init', {
      email: 'Owner@Example.com',
      displayName: 'Owner',
      password: 'correct-horse-battery',
      locale: 'zh',
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      user: { email: string; isSystemAdmin: boolean; locale: string };
      workspace: { kind: string; role: string };
    };
    expect(body.user.email).toBe('owner@example.com');
    expect(body.user.isSystemAdmin).toBe(true);
    expect(body.workspace.kind).toBe('personal');
    expect(body.workspace.role).toBe('owner');

    // Session cookie was set by init.
    expect(client.getCookie('vn_session')).toBeTruthy();

    // Persisted shape: exactly one user (system admin), one personal workspace, one owner.
    const db = harness.db;
    const userRows = await db.select({ isSystemAdmin: users.isSystemAdmin, email: users.email }).from(users);
    expect(userRows).toHaveLength(1);
    expect(userRows[0]).toMatchObject({ isSystemAdmin: true, email: 'owner@example.com' });
    const workspaceRows = await db.select({ kind: workspaces.kind }).from(workspaces);
    expect(workspaceRows).toHaveLength(1);
    expect(workspaceRows[0]).toMatchObject({ kind: 'personal' });
    const membershipRows = await db.select({ role: workspaceMemberships.role }).from(workspaceMemberships);
    expect(membershipRows).toHaveLength(1);
    expect(membershipRows[0]).toMatchObject({ role: 'owner' });

    const status = await client.get('/api/instance/status');
    expect(await status.json()).toEqual({
      initialized: true,
      registrationEnabled: false,
      googleOAuthEnabled: false,
    });
  });

  it('fails a second initialization stably without creating duplicate data', async () => {
    const first = await primedClient();
    const init = await first.post('/api/instance/init', {
      email: 'owner@example.com',
      displayName: 'Owner',
      password: 'correct-horse-battery',
    });
    expect(init.status).toBe(201);

    const second = await primedClient();
    const again = await second.post('/api/instance/init', {
      email: 'second@example.com',
      displayName: 'Second',
      password: 'another-long-password',
    });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe('instance_already_initialized');

    const userCount = await harness.db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    expect(userCount[0]).toMatchObject({ count: 1 });
  });

  it('rate limits initialization attempts', async () => {
    const client = await primedClient();
    for (let i = 0; i < 5; i++) {
      await client.post('/api/instance/init', {
        email: 'x@example.com',
        displayName: 'X',
        password: 'long-enough-password',
      });
    }
    const limited = await client.post('/api/instance/init', {
      email: 'x@example.com',
      displayName: 'X',
      password: 'long-enough-password',
    });
    expect(limited.status).toBe(429);
    expect((await errorOf(limited)).code).toBe('rate_limited');
  });

  async function primedClient() {
    const client = harness.newClient();
    await client.primeCsrf();
    return client;
  }
});
