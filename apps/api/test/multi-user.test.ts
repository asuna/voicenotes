import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  const admin = harness.newClient();
  await admin.primeCsrf();
  const init = await admin.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
});

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed in setup');
  return client;
}

describe('multiple Users with Personal Workspaces (full-app seam)', () => {
  it('provisions a User and a distinct Personal Workspace atomically', async () => {
    const admin = await adminClient();
    const created = await admin.post('/api/ops/users', {
      email: '  SECOND@example.com ',
      displayName: 'Second User',
      password: 'another-correct-password',
      locale: 'en',
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      user: { email: string; isSystemAdmin: boolean; locale: string };
      workspace: { id: string; kind: string; role: string };
    };
    expect(createdBody.user).toMatchObject({ email: 'second@example.com', isSystemAdmin: false, locale: 'en' });
    expect(createdBody.workspace).toMatchObject({ kind: 'personal', role: 'owner' });

    const second = harness.newClient();
    await second.primeCsrf();
    const login = await second.post('/api/auth/login', {
      email: 'second@example.com',
      password: 'another-correct-password',
    });
    expect(login.status).toBe(200);
    const secondIdentity = (await second.get('/api/auth/me').then((response) => response.json())) as {
      user: { email: string };
      workspace: { id: string; kind: string; role: string };
    };
    expect(secondIdentity.user.email).toBe('second@example.com');
    expect(secondIdentity.workspace).toMatchObject({ id: createdBody.workspace.id, kind: 'personal', role: 'owner' });

    const adminIdentity = (await admin.get('/api/auth/me').then((response) => response.json())) as {
      workspace: { id: string };
    };
    expect(secondIdentity.workspace.id).not.toBe(adminIdentity.workspace.id);
  });

  it('rejects duplicate normalized email without creating a partial account', async () => {
    const admin = await adminClient();
    const first = await admin.post('/api/ops/users', {
      email: 'second@example.com', displayName: 'Second', password: 'another-correct-password',
    });
    expect(first.status).toBe(201);

    const duplicate = await admin.post('/api/ops/users', {
      email: ' SECOND@EXAMPLE.COM ', displayName: 'Duplicate', password: 'another-correct-password',
    });
    expect(duplicate.status).toBe(409);
    expect((await errorOf(duplicate)).code).toBe('conflict');

    const second = harness.newClient();
    await second.primeCsrf();
    expect((await second.post('/api/auth/login', {
      email: 'second@example.com', password: 'another-correct-password',
    })).status).toBe(200);
  });

  it('keeps public registration disabled until a System Administrator enables it', async () => {
    const statusClient = harness.newClient();
    const status = await statusClient.get('/api/instance/status');
    expect(await status.json()).toMatchObject({ initialized: true, registrationEnabled: false });

    const applicant = harness.newClient();
    await applicant.primeCsrf();
    const denied = await applicant.post('/api/auth/register', {
      email: 'new@example.com', displayName: 'New User', password: 'another-correct-password',
    });
    expect(denied.status).toBe(403);
    expect((await errorOf(denied)).code).toBe('forbidden');

    const admin = await adminClient();
    const enabled = await admin.put('/api/ops/registration', { enabled: true });
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toMatchObject({ enabled: true });

    const registration = await applicant.post('/api/auth/register', {
      email: 'new@example.com', displayName: 'New User', password: 'another-correct-password', locale: 'zh',
    });
    expect(registration.status).toBe(201);
    expect(applicant.getCookie('vn_session')).toBeTruthy();
  });

  it('allows a System Administrator to disable a User and revokes their sessions', async () => {
    const admin = await adminClient();
    const created = await admin.post('/api/ops/users', {
      email: 'second@example.com', displayName: 'Second', password: 'another-correct-password',
    });
    const { user } = (await created.json()) as { user: { id: string } };

    const second = harness.newClient();
    await second.primeCsrf();
    expect((await second.post('/api/auth/login', {
      email: 'second@example.com', password: 'another-correct-password',
    })).status).toBe(200);

    const disabled = await admin.put(`/api/ops/users/${user.id}/disabled`, { disabled: true });
    expect(disabled.status).toBe(200);
    expect((await second.get('/api/auth/me')).status).toBe(401);

    const enabled = await admin.put(`/api/ops/users/${user.id}/disabled`, { disabled: false });
    expect(enabled.status).toBe(200);
    expect((await second.post('/api/auth/login', {
      email: 'second@example.com', password: 'another-correct-password',
    })).status).toBe(200);
  });
  it('keeps workspace-scoped discovery resources invisible across Users', async () => {
    const owner = await adminClient();
    const createdUser = await owner.post('/api/ops/users', {
      email: 'second@example.com', displayName: 'Second', password: 'another-correct-password',
    });
    expect(createdUser.status).toBe(201);

    const tagResponse = await owner.post('/api/tags', { name: 'Private tag' });
    expect(tagResponse.status).toBe(201);
    const { tag } = (await tagResponse.json()) as { tag: { id: string } };

    const second = harness.newClient();
    await second.primeCsrf();
    expect((await second.post('/api/auth/login', {
      email: 'second@example.com', password: 'another-correct-password',
    })).status).toBe(200);
    const tags = (await second.get('/api/tags').then((response) => response.json())) as { tags: unknown[] };
    expect(tags.tags).toHaveLength(0);
    expect((await second.patch(`/api/tags/${tag.id}`, { name: 'Stolen tag' })).status).toBe(404);
    expect((await second.get('/api/ops/users')).status).toBe(403);
  });
  it('rate limits public registration by the trusted client address, not spoofed forwarding headers', async () => {
    const admin = await adminClient();
    expect((await admin.put('/api/ops/registration', { enabled: true })).status).toBe(200);
    const applicant = harness.newClient();
    await applicant.primeCsrf();
    const makeRequest = (index: number) => fetch(`${harness.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `vn_csrf=${applicant.getCookie('vn_csrf')}`,
        'x-csrf-token': applicant.getCookie('vn_csrf')!,
        'x-forwarded-for': `198.51.100.${index}`,
      },
      body: JSON.stringify({ email: 'limited@example.com', displayName: 'Limited', password: 'registration-password' }),
    });
    expect((await makeRequest(1)).status).toBe(201);
    for (let index = 2; index <= 5; index++) expect((await makeRequest(index)).status).toBe(409);
    const limited = await makeRequest(6);
    expect(limited.status).toBe(429);
    expect((await errorOf(limited)).code).toBe('rate_limited');
  });
});
