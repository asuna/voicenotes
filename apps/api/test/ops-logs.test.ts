import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { requestLogs } from '@voicenotes/db';
import { pruneRequestLogs } from '../src/modules/ops/request-log.js';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);
let harness: ApiHarness;
const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

async function ownerClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('instance init failed');
  const login = await client.post('/api/auth/login', OWNER);
  if (login.status !== 200) throw new Error('owner login failed');
  return client;
}

interface LogRow {
  level: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  requestId: string;
  actorEmail: string | null;
  errorCode: string | null;
  message: string | null;
}

async function fetchLogs(
  client: ReturnType<typeof harness.newClient>,
  query = '',
): Promise<{ logs: LogRow[]; total: number; errorCodes: string[] }> {
  const response = await client.get(`/api/ops/logs${query ? `?${query}` : ''}`);
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return JSON.parse(body) as { logs: LogRow[]; total: number; errorCodes: string[] };
}

/** The write is fire-and-forget, so a fresh row may land a tick later. */
async function waitForLog(
  client: ReturnType<typeof harness.newClient>,
  predicate: (log: LogRow) => boolean,
  query = '',
): Promise<LogRow> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const payload = await fetchLogs(client, query);
    const found = payload.logs.find(predicate);
    if (found) return found;
    if (Date.now() > deadline) throw new Error('request log did not appear');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** One real upload so a provider failure has a genuine attempt behind it. */
async function uploadWav(client: ReturnType<typeof harness.newClient>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post('/api/uploads/sessions', {
    filename: 'failing-meeting.wav',
    sizeBytes: buffer.length,
  });
  const { id } = (await created.json()) as { id: string };
  await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
    },
    body: new Uint8Array(buffer),
  });
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
  expect(complete.status).toBe(201);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

async function waitForTranscription(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  status: string,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { stages: Array<{ stage: string; status: string }> };
    const stage = body.stages.find((candidate) => candidate.stage === 'transcription');
    if (stage?.status === status) return;
    if (Date.now() > deadline) throw new Error(`stage never reached ${status}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('ops request log', () => {
  it('records a request with its status, latency, actor and request id', async () => {
    const client = await ownerClient();
    const created = await client.post('/api/workspaces', { name: 'Log Team' });
    expect(created.status).toBe(201);

    const log = await waitForLog(client, (entry) => entry.path === '/api/workspaces' && entry.method === 'POST');
    expect(log.statusCode).toBe(201);
    expect(log.level).toBe('info');
    expect(log.actorEmail).toBe(OWNER.email);
    expect(log.requestId).not.toBe('');
    expect(log.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('marks a failed request as a warning with its stable error code', async () => {
    const client = await ownerClient();
    const missing = await client.get('/api/sessions/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);

    const log = await waitForLog(client, (entry) => entry.path === '/api/sessions/00000000-0000-4000-8000-000000000000');
    expect(log.statusCode).toBe(404);
    expect(log.level).toBe('warn');
    expect(log.errorCode).toBe('not_found');
  });

  it('filters by level, status bucket, path prefix, error code and search text', async () => {
    const client = await ownerClient();
    await client.get('/api/sessions/00000000-0000-4000-8000-000000000000');
    await client.post('/api/workspaces', { name: 'Filter Team' });
    await waitForLog(client, (entry) => entry.errorCode === 'not_found');
    await waitForLog(client, (entry) => entry.path === '/api/workspaces');

    const warnings = await fetchLogs(client, 'level=warn');
    expect(warnings.logs.every((entry) => entry.level === 'warn')).toBe(true);
    expect(warnings.logs.some((entry) => entry.errorCode === 'not_found')).toBe(true);

    const fourXx = await fetchLogs(client, 'status=4xx');
    expect(fourXx.logs.every((entry) => entry.statusCode >= 400 && entry.statusCode < 500)).toBe(true);

    const byPath = await fetchLogs(client, 'path=/api/workspaces');
    expect(byPath.logs.length).toBeGreaterThan(0);
    expect(byPath.logs.every((entry) => entry.path.startsWith('/api/workspaces'))).toBe(true);

    const byCode = await fetchLogs(client, 'errorCode=not_found');
    expect(byCode.logs.every((entry) => entry.errorCode === 'not_found')).toBe(true);
    expect(byCode.errorCodes).toContain('not_found');

    const bySearch = await fetchLogs(client, 'q=00000000-0000-4000-8000-000000000000');
    expect(bySearch.logs.some((entry) => entry.path.includes('00000000-0000-4000'))).toBe(true);

    const byMethod = await fetchLogs(client, 'method=POST');
    expect(byMethod.logs.every((entry) => entry.method === 'POST')).toBe(true);
  });

  it('does not log its own traffic', async () => {
    const client = await ownerClient();
    await client.post('/api/workspaces', { name: 'Quiet Team' });
    await waitForLog(client, (entry) => entry.path === '/api/workspaces');

    const logs = await fetchLogs(client);
    expect(logs.logs.some((entry) => entry.path.startsWith('/api/ops/logs'))).toBe(false);
  });

  it('is restricted to the System Administrator', async () => {
    const owner = await ownerClient();
    const created = await owner.post('/api/ops/users', {
      email: 'member@example.com',
      displayName: 'Member',
      password: 'correct-horse-battery',
      isSystemAdmin: false,
    });
    expect(created.status).toBe(201);

    const member = harness.newClient();
    await member.primeCsrf();
    const login = await member.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'correct-horse-battery',
    });
    expect(login.status).toBe(200);
    const denied = await member.get('/api/ops/logs');
    expect(denied.status).toBe(403);
    const failures = await member.get('/api/ops/failures');
    expect(failures.status).toBe(403);
  });

  it('lists failed provider attempts with their stage, provider and session', async () => {
    const client = await ownerClient();
    const saved = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'bad-key',
    });
    expect(saved.status).toBe(200);
    const voiceSessionId = await uploadWav(client);
    await waitForTranscription(client, voiceSessionId, 'failed');

    const response = await client.get('/api/ops/failures?errorCode=provider_auth_failed');
    const body = await response.text();
    expect(response.status, body).toBe(200);
    const payload = JSON.parse(body) as {
      failures: Array<{
        stage: string;
        provider: string;
        attemptNumber: number;
        voiceSessionId: string;
        errorCode: string | null;
      }>;
      errorCodes: string[];
      providers: string[];
    };
    const failure = payload.failures.find((entry) => entry.voiceSessionId === voiceSessionId);
    expect(failure).toMatchObject({
      stage: 'transcription',
      provider: 'openai',
      errorCode: 'provider_auth_failed',
    });
    expect(payload.errorCodes).toContain('provider_auth_failed');
    expect(payload.providers).toContain('openai');
  });

  it('drops rows past the retention window', async () => {
    const client = await ownerClient();
    await harness.db.insert(requestLogs).values({
      id: '88888888-8888-7888-8888-888888888888',
      level: 'info',
      method: 'GET',
      path: '/api/old',
      statusCode: 200,
      durationMs: 1,
      requestId: 'old-request',
      createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
    });

    expect(await pruneRequestLogs(harness.db, 7)).toBeGreaterThanOrEqual(1);
    const rows = await harness.db.select().from(requestLogs).where(eq(requestLogs.path, '/api/old'));
    expect(rows).toHaveLength(0);
    const logs = await fetchLogs(client);
    expect(logs.logs.some((entry) => entry.requestId === 'old-request')).toBe(false);
  });
});
