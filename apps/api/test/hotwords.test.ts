import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEvents, workspaceSettings } from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const PASSWORD = 'hotword-pass';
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

async function makeUser(email: string, displayName: string) {
  const admin = await adminClient();
  const created = await admin.post('/api/ops/users', { email, displayName, password: PASSWORD });
  if (created.status !== 201) throw new Error(`user provisioning failed for ${email}`);
  const body = (await created.json()) as { user: { id: string }; workspace: { id: string } };
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return { client, userId: body.user.id, personalWorkspaceId: body.workspace.id };
}

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed in setup');
  return client;
}

describe('workspace hotwords (transcription biasing)', () => {
  it('defaults to empty, saves with normalization, and reads back', async () => {
    const owner = await makeUser('hotword-owner@example.com', 'Hotword Owner');

    const initial = await owner.client.get('/api/workspace/hotwords');
    expect(initial.status).toBe(200);
    expect(((await initial.json()) as { hotwords: string }).hotwords).toBe('');

    const saved = await owner.client.put('/api/workspace/hotwords', {
      hotwords: 'VoiceNotes\n\n   张伟  \n\n\n间位麻醉',
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { hotwords: string }).hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    const readBack = await owner.client.get('/api/workspace/hotwords');
    expect(((await readBack.json()) as { hotwords: string }).hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    const rows = await harness.db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, owner.personalWorkspaceId));
    expect(rows[0]?.hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    // Every accepted save is audited.
    const audits = await harness.db
      .select({ summary: auditEvents.summary })
      .from(auditEvents)
      .where(and(eq(auditEvents.workspaceId, owner.personalWorkspaceId), eq(auditEvents.action, 'workspace.hotwords')));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.summary).toBe('3 terms');
  });

  it('caps the list at 200 terms and rejects oversized payloads', async () => {
    const owner = await makeUser('hotword-cap@example.com', 'Cap');

    const capped = await owner.client.put('/api/workspace/hotwords', {
      hotwords: Array.from({ length: 250 }, (_, i) => `term-${i}`).join('\n'),
    });
    expect(capped.status).toBe(200);
    const normalized = ((await capped.json()) as { hotwords: string }).hotwords;
    expect(normalized.split('\n')).toHaveLength(200);
    expect(normalized.startsWith('term-0')).toBe(true);

    const oversized = await owner.client.put('/api/workspace/hotwords', {
      hotwords: 'x'.repeat(4001),
    });
    expect(oversized.status).toBe(400);
    expect((await errorOf(oversized)).code).toBe('validation_error');
  });

  it('is readable by members but writable only by admins/owners', async () => {
    const owner = await makeUser('hot-team-owner@example.com', 'Team Owner');
    const member = await makeUser('hot-team-member@example.com', 'Team Member');
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Hotword Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const added = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'hot-team-member@example.com',
    });
    expect(added.status).toBe(201);

    const teamHeaders = { 'x-workspace-id': teamId };
    const saved = await owner.client.put(
      '/api/workspace/hotwords',
      { hotwords: 'DeepSeek' },
      teamHeaders,
    );
    expect(saved.status).toBe(200);

    // Member reads the team list…
    const read = await member.client.get('/api/workspace/hotwords', teamHeaders);
    expect(read.status).toBe(200);
    expect(((await read.json()) as { hotwords: string }).hotwords).toBe('DeepSeek');

    // …but cannot write it.
    const forbidden = await member.client.put(
      '/api/workspace/hotwords',
      { hotwords: 'nope' },
      teamHeaders,
    );
    expect(forbidden.status).toBe(403);
    expect((await errorOf(forbidden)).code).toBe('forbidden');
  });
});
