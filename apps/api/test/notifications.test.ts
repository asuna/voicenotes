import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notifications } from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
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

async function authedWithFailingSummary() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  // Transcription works; summary is rate limited.
  const transcriptionSave = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability: 'transcription',
    provider: 'openai',
    model: 'whisper-1',
    baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    credential: 'good-key',
  });
  if (transcriptionSave.status !== 200) throw new Error('transcription config failed');
  const summarySave = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability: 'summary',
    provider: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: `${harness.mockProviders.baseUrl}/ratelimited/openai/v1`,
    credential: 'good-key',
  });
  if (summarySave.status !== 200) throw new Error('summary config failed');
  return client;
}

async function createFailedSummarySession(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'notify-meeting.wav',
    sizeBytes: buffer.length,
    options: { autoNote: true },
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
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };
  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { session: { status: string } };
    if (body.session.status === 'note_failed') return voiceSessionId;
    if (Date.now() > deadline) throw new Error(`pipeline stalled: ${body.session.status}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// fresh transform
 describe('notifications (full-app seam)', () => {
  it('creates deduped in-app notifications for summary failures', async () => {
    const client = await authedWithFailingSummary();
    const voiceSessionId = await createFailedSummarySession(client);

    const list = await client.get('/api/notifications');
    const body = (await list.json()) as {
      notifications: Array<{ id: string; kind: string; title: string; summary: string; read: boolean; voiceSessionId: string | null }>;
    };
    const failures = body.notifications.filter((notification) => notification.kind === 'note_failed');
    expect(failures).toHaveLength(1); // deduped
    expect(failures[0]).toMatchObject({ read: false, voiceSessionId });
    expect(failures[0]!.title).toBe('纪要生成失败');
    expect(failures[0]!.summary).toContain('provider_rate_limited');
    // Safe payloads only: no raw provider bodies.
    expect(JSON.stringify(body)).not.toContain('rate limited');

    // Mark read.
    const read = await client.post(`/api/notifications/${failures[0]!.id}/read`, {});
    expect(read.status).toBe(200);
    const unreadList = (await (await client.get('/api/notifications?unread=true')).json()) as {
      notifications: Array<{ id: string }>;
    };
    expect(unreadList.notifications.some((notification) => notification.id === failures[0]!.id)).toBe(false);
  });

  it('stage retries do not duplicate notifications until a new attempt fails', async () => {
    const client = await authedWithFailingSummary();
    const voiceSessionId = await createFailedSummarySession(client);

    // Retry → new attempt → new failure → second notification (distinct attempt).
    await client.post(`/api/sessions/${voiceSessionId}/stages/summary/retry`, {});
    const deadline = Date.now() + 20_000;
    for (;;) {
      const list = await client.get('/api/notifications');
      const body = (await list.json()) as { notifications: Array<{ kind: string }> };
      if (body.notifications.filter((notification) => notification.kind === 'note_failed').length >= 2) break;
      if (Date.now() > deadline) throw new Error('retry notification missing');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    // Read all clears unread.
    await client.post('/api/notifications/read-all', {});
    const unreadList = (await (await client.get('/api/notifications?unread=true')).json()) as {
      notifications: Array<{ id: string }>;
    };
    expect(unreadList.notifications).toHaveLength(0);
  });

  it('recording expiry sweep generates a once-per-recording reminder', async () => {
    const client = await authedWithFailingSummary();
    const voiceSessionId = await createFailedSummarySession(client);

    // Make the recording expire within 24h.
    await harness.db.execute(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`update recordings set retention_expires_at = now() + interval '12 hours' where voice_session_id = ${voiceSessionId}`,
    );
    const { runLifecycleSweep } = await import('../src/modules/lifecycle/lifecycle.routes.js');
    await runLifecycleSweep({ db: harness.db, mediaStore: harness.mediaStore });
    // Run again: dedupe prevents a second reminder.
    await runLifecycleSweep({ db: harness.db, mediaStore: harness.mediaStore });

    const rows = await harness.db
      .select({ kind: notifications.kind })
      .from(notifications)
      .where(eq(notifications.kind, 'recording_expiring'));
    expect(rows).toHaveLength(1);
  });

  it('requires authentication for notification endpoints', async () => {
    await authedWithFailingSummary(); // initialize the instance first
    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    const list = await anonymous.get('/api/notifications');
    expect(list.status).toBe(401);
  });
});
