import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';
import { totpCode } from '../src/lib/totp.js';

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
});

async function initOwner() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error(`init failed: ${init.status}`);
  const body = (await init.json()) as { user: { id: string } };
  return { client, userId: body.user.id };
}

async function enableMfa(client: ReturnType<typeof harness.newClient>) {
  const setup = await client.post('/api/settings/mfa/setup', {});
  expect(setup.status).toBe(200);
  const { secret, otpauthUri } = (await setup.json()) as { secret: string; otpauthUri: string };
  expect(otpauthUri).toContain('otpauth://totp/');
  const wrong = totpCode(secret) === '000000' ? '111111' : '000000';
  const badConfirm = await client.post('/api/settings/mfa/confirm', { code: wrong });
  expect(badConfirm.status).toBe(401);
  expect((await errorOf(badConfirm)).code).toBe('invalid_mfa_code');
  const confirm = await client.post('/api/settings/mfa/confirm', { code: totpCode(secret) });
  expect(confirm.status).toBe(200);
  const { recoveryCodes } = (await confirm.json()) as { recoveryCodes: string[] };
  expect(recoveryCodes).toHaveLength(8);
  expect(new Set(recoveryCodes).size).toBe(8);
  return { secret, recoveryCodes };
}

describe('MFA (full-app seam)', () => {
  it('enrolls TOTP, challenges password login, accepts TOTP and one-time recovery codes, and disables with password + code', async () => {
    const { client: owner } = await initOwner();
    const initial = (await (await owner.get('/api/settings/mfa')).json()) as {
      enabled: boolean;
      hasPassword: boolean;
      recoveryCodesRemaining: number;
    };
    expect(initial).toEqual({ enabled: false, hasPassword: true, recoveryCodesRemaining: 0 });

    const { secret, recoveryCodes } = await enableMfa(owner);
    const enabled = (await (await owner.get('/api/settings/mfa')).json()) as {
      enabled: boolean;
      recoveryCodesRemaining: number;
    };
    expect(enabled).toEqual({ enabled: true, hasPassword: true, recoveryCodesRemaining: 8 });

    const first = harness.newClient();
    await first.primeCsrf();
    const firstLogin = await first.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    expect(firstLogin.status).toBe(200);
    const firstBody = (await firstLogin.json()) as { mfaRequired: boolean; challengeToken: string };
    expect(firstBody.mfaRequired).toBe(true);
    expect(first.getCookie('vn_session')).toBeUndefined();
    expect((await first.get('/api/auth/me')).status).toBe(401);

    // A challenge token cannot be replayed as a browser session cookie.
    const hijack = harness.newClient();
    hijack.setCookie('vn_session', firstBody.challengeToken);
    expect((await hijack.get('/api/auth/me')).status).toBe(401);

    const wrongMfa = await first.post('/api/auth/login/mfa', {
      challengeToken: firstBody.challengeToken,
      code: totpCode(secret) === '000000' ? '111111' : '000000',
    });
    expect(wrongMfa.status).toBe(401);
    expect((await errorOf(wrongMfa)).code).toBe('invalid_mfa_code');
    const verified = await first.post('/api/auth/login/mfa', {
      challengeToken: firstBody.challengeToken,
      code: totpCode(secret),
    });
    expect(verified.status).toBe(200);
    expect((await first.get('/api/auth/me')).status).toBe(200);

    // Recovery codes work once; reusing the same code is rejected.
    const recoveryClient = harness.newClient();
    await recoveryClient.primeCsrf();
    const recoveryLogin = await recoveryClient.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    const recoveryChallenge = (await recoveryLogin.json()) as { challengeToken: string };
    const recoveryOk = await recoveryClient.post('/api/auth/login/mfa', {
      challengeToken: recoveryChallenge.challengeToken,
      code: recoveryCodes[0],
    });
    expect(recoveryOk.status).toBe(200);
    expect((await (await owner.get('/api/settings/mfa')).json())).toMatchObject({
      enabled: true,
      recoveryCodesRemaining: 7,
    });

    const replayClient = harness.newClient();
    await replayClient.primeCsrf();
    const replayLogin = await replayClient.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    const replayChallenge = (await replayLogin.json()) as { challengeToken: string };
    const replay = await replayClient.post('/api/auth/login/mfa', {
      challengeToken: replayChallenge.challengeToken,
      code: recoveryCodes[0],
    });
    expect(replay.status).toBe(401);
    expect((await errorOf(replay)).code).toBe('invalid_mfa_code');

    // Disabling needs the current password and a valid factor; other sessions end.
    const wrongPassword = await recoveryClient.post('/api/settings/mfa/disable', {
      password: 'not-the-password',
      code: totpCode(secret),
    });
    expect(wrongPassword.status).toBe(401);
    expect((await errorOf(wrongPassword)).code).toBe('invalid_credentials');
    const disabled = await recoveryClient.post('/api/settings/mfa/disable', {
      password: OWNER.password,
      code: totpCode(secret),
    });
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ enabled: false });
    expect((await first.get('/api/auth/me')).status).toBe(401);
    expect((await recoveryClient.get('/api/auth/me')).status).toBe(200);

    const plain = harness.newClient();
    await plain.primeCsrf();
    const plainLogin = await plain.post('/api/auth/login', {
      email: OWNER.email,
      password: OWNER.password,
    });
    expect(plainLogin.status).toBe(200);
    expect((await plainLogin.json()) as { mfaRequired?: boolean }).not.toHaveProperty('mfaRequired');
    expect(plain.getCookie('vn_session')).toBeDefined();
  });

  it('lets a System Administrator reset another user’s MFA and ends that user’s sessions', async () => {
    const { client: owner, userId: ownerId } = await initOwner();
    const created = await owner.post('/api/ops/users', {
      displayName: 'Member',
      email: 'member@example.com',
      password: 'member-pass-1234',
      locale: 'en',
    });
    expect(created.status).toBe(201);
    const { user: member } = (await created.json()) as { user: { id: string } };

    const memberClient = harness.newClient();
    await memberClient.primeCsrf();
    const memberLogin = await memberClient.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'member-pass-1234',
    });
    expect(memberLogin.status).toBe(200);
    await enableMfa(memberClient);

    const listed = (await (await owner.get('/api/ops/users')).json()) as {
      users: Array<{ id: string; mfaEnabled: boolean }>;
    };
    expect(listed.users.find((item) => item.id === member.id)?.mfaEnabled).toBe(true);

    const selfReset = await owner.post(`/api/ops/users/${ownerId}/mfa-reset`, {});
    expect(selfReset.status).toBe(409);
    const reset = await owner.post(`/api/ops/users/${member.id}/mfa-reset`, {});
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ userId: member.id, mfaEnabled: false });
    expect((await memberClient.get('/api/auth/me')).status).toBe(401);

    const fresh = harness.newClient();
    await fresh.primeCsrf();
    const freshLogin = await fresh.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'member-pass-1234',
    });
    expect(freshLogin.status).toBe(200);
    expect((await freshLogin.json()) as { mfaRequired?: boolean }).not.toHaveProperty('mfaRequired');
    expect((await fresh.get('/api/settings/mfa')).status).toBe(200);
  });
});
