import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authSessions } from '@voicenotes/db';
import { loginWithPassword } from '../src/modules/instance/instance.service.js';
import { resetUserPassword } from '../src/modules/instance/password-reset.service.js';
import { startApiHarness, type ApiHarness } from './harness.js';

let harness: ApiHarness;
const EMAIL = 'owner@example.com';
const OLD_PASSWORD = 'old-correct-password';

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
  const response = await client.post('/api/instance/init', {
    email: EMAIL,
    password: OLD_PASSWORD,
    displayName: 'Owner',
  });
  if (response.status !== 201) throw new Error('instance initialization failed');
});

describe('resetUserPassword', () => {
  it('updates the password and revokes all existing sessions', async () => {
    await loginWithPassword(harness.db, harness.hasher, { email: EMAIL, password: OLD_PASSWORD });
    const existingSessions = await harness.db.select().from(authSessions);
    expect(existingSessions.length).toBeGreaterThan(0);

    await resetUserPassword(harness.db, harness.hasher, EMAIL, 'new-correct-password');

    const revokedSessions = await harness.db.select().from(authSessions);
    expect(revokedSessions.every((session) => session.revokedAt !== null)).toBe(true);
    expect(revokedSessions.every((session) => session.revokedReason === 'password_reset')).toBe(true);
    await expect(loginWithPassword(harness.db, harness.hasher, { email: EMAIL, password: OLD_PASSWORD }))
      .rejects.toMatchObject({ code: 'invalid_credentials' });
    await expect(loginWithPassword(harness.db, harness.hasher, { email: EMAIL, password: 'new-correct-password' }))
      .resolves.toMatchObject({ identity: { user: { email: EMAIL } } });
  });

  it('rejects invalid passwords and unknown users', async () => {
    await expect(resetUserPassword(harness.db, harness.hasher, EMAIL, 'short')).rejects.toThrow();
    await expect(resetUserPassword(harness.db, harness.hasher, 'missing@example.com', 'new-correct-password'))
      .rejects.toMatchObject({ code: 'not_found' });
  });
});
