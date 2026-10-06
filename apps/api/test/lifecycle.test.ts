import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { actionItems, notes, recordings, shares, transcriptSegments, transcripts, voiceSessions } from '@voicenotes/db';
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

async function authed() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
  }
  return client;
}

async function sessionWithEverything(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'lifecycle-meeting.wav',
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
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('retention + recycle bin lifecycle (full-app seam)', () => {
  it('soft deletes into recycle bin, kills shares, excludes from listing/search, restores', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithEverything(client);

    // Create + read a share so we can prove deletion kills it.
    const share = await client.post(`/api/sessions/${voiceSessionId}/shares`, {});
    const shareBody = (await share.json()) as { shareId: string; urlToken: string };
    const before = await fetch(
      `${harness.baseUrl}/api/public/shares/${shareBody.shareId}?token=${shareBody.urlToken}`,
    );
    expect(before.status).toBe(200);

    const del = await client.post(`/api/sessions/${voiceSessionId}/delete`, {});
    expect(del.status).toBe(200);
    const delBody = (await del.json()) as { purgeAfter: string };
    expect(new Date(delBody.purgeAfter).getTime()).toBeGreaterThan(Date.now());

    // Share dead immediately.
    const afterShare = await fetch(
      `${harness.baseUrl}/api/public/shares/${shareBody.shareId}?token=${shareBody.urlToken}`,
    );
    expect(afterShare.status).toBe(404);

    // Excluded from listing and search.
    const listed = (await (await client.get('/api/sessions')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(listed.sessions.map((session) => session.id)).not.toContain(voiceSessionId);
    const searched = (await (await client.get('/api/sessions?q=lifecycle')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(searched.sessions.map((session) => session.id)).not.toContain(voiceSessionId);

    // Restore.
    const restore = await client.post(`/api/sessions/${voiceSessionId}/restore`, {});
    expect(restore.status).toBe(200);
    const restoredList = (await (await client.get('/api/sessions')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(restoredList.sessions.map((session) => session.id)).toContain(voiceSessionId);
    // Revoked share stays revoked after restore (deliberate).
    const restoredShare = await fetch(
      `${harness.baseUrl}/api/public/shares/${shareBody.shareId}?token=${shareBody.urlToken}`,
    );
    expect(restoredShare.status).toBe(404);
  });

  it('purges permanently: DB rows and media gone; purge is idempotent', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithEverything(client);

    const keyRows = await harness.db
      .select({ storageKey: recordings.storageKey })
      .from(recordings)
      .where(eq(recordings.voiceSessionId, voiceSessionId));
    const storageKey = keyRows[0]!.storageKey;
    expect(await harness.mediaStore.stat(storageKey)).not.toBeNull();

    const purge = await client.post(`/api/sessions/${voiceSessionId}/purge`, {});
    expect(purge.status).toBe(200);
    expect(await harness.mediaStore.stat(storageKey)).toBeNull();

    const rows = await harness.db
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    expect(rows).toHaveLength(0);

    // Idempotent: second purge succeeds without error.
    const again = await client.post(`/api/sessions/${voiceSessionId}/purge`, {});
    expect(again.status).toBe(200);
  });

  it('retention sweep deletes expired recordings only; purge sweep removes due sessions', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithEverything(client);

    // Backdate recording retention to now.
    await harness.db.execute(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`update recordings set retention_expires_at = now() where voice_session_id = ${voiceSessionId}`,
    );

    const { runLifecycleSweep } = await import('../src/modules/lifecycle/lifecycle.routes.js');
    const sweep = await runLifecycleSweep({ db: harness.db, mediaStore: harness.mediaStore });
    expect(sweep.expiredRecordings).toBeGreaterThanOrEqual(1);

    // Recording gone; transcript/note/action items retained.
    const recordingRows = await harness.db
      .select({ id: recordings.id })
      .from(recordings)
      .where(eq(recordings.voiceSessionId, voiceSessionId));
    expect(recordingRows).toHaveLength(0);
    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      transcript: unknown;
      note: unknown;
    };
    expect(detail.transcript).not.toBeNull();
    expect(detail.note).not.toBeNull();

    // Purge sweep: backdate a binned session.
    await client.post(`/api/sessions/${voiceSessionId}/delete`, {});
    await harness.db.execute(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`update voice_sessions set purge_after = now() - interval '1 minute' where id = ${voiceSessionId}`,
    );
    const sweep2 = await runLifecycleSweep({ db: harness.db, mediaStore: harness.mediaStore });
    expect(sweep2.purgedSessions).toBeGreaterThanOrEqual(1);
    const rows = await harness.db
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    expect(rows).toHaveLength(0);
  });

  it('manual recording-only delete keeps the transcript and note', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithEverything(client);
    const del = await client.post(`/api/sessions/${voiceSessionId}/recording/delete`, {});
    expect(del.status).toBe(200);
    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      transcript: unknown;
      note: unknown;
      recording: unknown;
    };
    expect(detail.transcript).not.toBeNull();
    expect(detail.note).not.toBeNull();
  });

  it('sets retention policy with validated day values', async () => {
    const client = await authed();
    const bad = await client.put('/api/workspace/retention', { retentionDays: 45 });
    expect(bad.status).toBe(400);
    const ok = await client.put('/api/workspace/retention', { retentionDays: 30 });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { retentionDays: number }).retentionDays).toBe(30);
  });
});
