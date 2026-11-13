import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const PASSWORD = 'audit-pass-word';

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  // Initialize first: no account exists yet, so adminClient() cannot log in.
  const init = harness.newClient();
  await init.primeCsrf();
  const created = await init.post('/api/instance/init', ADMIN);
  if (created.status !== 201) throw new Error('instance init failed in setup');
});

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed in setup');
  return client;
}

async function memberClient(email: string, displayName: string) {
  const admin = await adminClient();
  const created = await admin.post('/api/ops/users', { email, displayName, password: PASSWORD });
  if (created.status !== 201) throw new Error(`user provisioning failed for ${email}`);
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return client;
}

interface AuditListBody {
  events: Array<{
    id: string;
    action: string;
    resourceKind: string;
    resourceId: string;
    summary: string;
    createdAt: string;
    workspaceName: string | null;
    actorEmail: string | null;
    actorName: string | null;
  }>;
  total: number;
  page: number;
  pageSize: number;
  actions: string[];
}

async function listAudit(
  client: ReturnType<ApiHarness['newClient']>,
  query = '',
): Promise<AuditListBody> {
  const response = await client.get(`/api/ops/audit-events${query ? `?${query}` : ''}`);
  expect(response.status).toBe(200);
  return (await response.json()) as AuditListBody;
}

describe('audit trail (system administrator)', () => {
  it('is readable only by the System Administrator', async () => {
    const member = await memberClient('audit-member@example.com', 'Audit Member');
    const forbidden = await member.get('/api/ops/audit-events');
    expect(forbidden.status).toBe(403);
  });

  it('records user actions with actor, workspace and safe summary', async () => {
    const member = await memberClient('audit-owner@example.com', 'Audit Owner');

    const tag = await member.post('/api/tags', { name: '客户会议' });
    expect(tag.status).toBe(201);
    const tagId = ((await tag.json()) as { tag: { id: string } }).tag.id;

    const admin = await adminClient();
    const body = await listAudit(admin);
    const created = body.events.find((event) => event.action === 'tag.create');
    expect(created).toBeDefined();
    expect(created!.actorEmail).toBe('audit-owner@example.com');
    expect(created!.resourceKind).toBe('tag');
    expect(created!.resourceId).toBe(tagId);
    expect(created!.summary).toBe('客户会议');
    expect(created!.workspaceName).toBe('Audit Owner');
    expect(body.actions).toContain('tag.create');
    expect(body.actions).toContain('user.create');

    // Rename and delete are their own actions.
    await member.patch(`/api/tags/${tagId}`, { name: '重要会议' });
    await member.delete(`/api/tags/${tagId}`);
    const after = await listAudit(admin);
    expect(after.events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['tag.update', 'tag.delete']),
    );
  });

  it('records an uploaded voice session', async () => {
    const member = await memberClient('audit-upload@example.com', 'Audit Upload');
    const admin = await adminClient();
    await admin.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/echoprompt/openai/v1`,
      credential: 'good-key',
    });

    const dir = await mkdtemp(join(tmpdir(), 'vn-audit-'));
    const path = join(dir, 'fixture.wav');
    await promisify(execFile)(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
      { timeout: 60_000 },
    );
    const buffer = await readFile(path);
    await rm(dir, { recursive: true, force: true });

    const session = await member.post('/api/uploads/sessions', {
      filename: 'audit-recording.wav',
      sizeBytes: buffer.length,
      options: {},
    });
    const { id } = (await session.json()) as { id: string };
    await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${member.getCookie('vn_session')}; vn_csrf=${member.getCookie('vn_csrf')}`,
        'x-csrf-token': member.getCookie('vn_csrf')!,
      },
      body: new Uint8Array(buffer),
    });
    const completed = await member.post(`/api/uploads/sessions/${id}/complete`, {});
    expect(completed.status).toBe(201);
    const { voiceSessionId } = (await completed.json()) as { voiceSessionId: string };

    const body = await listAudit(admin, 'action=voice_session.create');
    expect(body.events).toHaveLength(1);
    expect(body.events[0]!.resourceId).toBe(voiceSessionId);
    expect(body.events[0]!.summary).toBe('audit-recording');
  });

  it('filters by action and text, sorts by time, and pages in SQL', async () => {
    const member = await memberClient('audit-filters@example.com', 'Filter Owner');
    await member.post('/api/tags', { name: 'Alpha' });
    await member.post('/api/tags', { name: 'Beta' });
    await member.post('/api/tags', { name: 'Gamma' });

    const admin = await adminClient();

    const filtered = await listAudit(admin, 'action=tag.create');
    expect(filtered.events).toHaveLength(3);
    expect(filtered.actions).toContain('tag.create');

    const searched = await listAudit(admin, 'q=audit-filters%40example.com&action=tag.create');
    expect(searched.events).toHaveLength(3);

    const bySummary = await listAudit(admin, 'q=beta&action=tag.create');
    expect(bySummary.events).toHaveLength(1);
    expect(bySummary.events[0]!.summary).toBe('Beta');

    const page1 = await listAudit(admin, 'action=tag.create&pageSize=2&page=1');
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);
    expect(page1.total).toBe(3);
    expect(page1.events).toHaveLength(2);
    const page2 = await listAudit(admin, 'action=tag.create&pageSize=2&page=2');
    expect(page2.events).toHaveLength(1);

    // Newest first by default; `order=asc` reverses it.
    const newest = Date.parse(page1.events[0]!.createdAt);
    const oldest = Date.parse(page1.events[1]!.createdAt);
    expect(newest).toBeGreaterThanOrEqual(oldest);
    const ascending = await listAudit(admin, 'action=tag.create&order=asc');
    expect(ascending.events[0]!.summary).toBe('Alpha');
    expect(ascending.events.at(-1)!.summary).toBe('Gamma');

    // Rejects nonsense paging instead of returning everything.
    const invalid = await admin.get('/api/ops/audit-events?pageSize=0');
    expect(invalid.status).toBe(400);
  });
});
