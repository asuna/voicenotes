import { exec } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, runMigrations, LocalMediaStore, pruneExpiredUploadSessions } from '@voicenotes/db';
import { startApiHarness, type ApiHarness } from './harness.js';

const execAsync = promisify(exec);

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

async function sessionWithNote(client: ReturnType<typeof harness.newClient>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execAsync(
    `ffmpeg -y -f lavfi -i "sine=frequency=440:duration=1" -c:a pcm_s16le "${path}"`,
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  const created = await client.post('/api/uploads/sessions', {
    filename: 'backup-meeting.wav',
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
  expect(complete.status).toBe(201);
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

describe('backup + restore integrity (full-app seam)', () => {
  it('pg_dump restores into a fresh database with consistent media, ownership, and processing state', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);

    // Documented backup path: pg_dump inside the postgres container. Provider
    // credentials are AEAD ciphertext at rest, so the dump cannot leak them.
    const dumpResult = await harness.pgContainer.exec([
      'sh',
      '-c',
      'pg_dump -U test -d test --no-owner --no-privileges > /tmp/vn-dump.sql && grep -c voice_sessions /tmp/vn-dump.sql',
    ]);
    expect(dumpResult.exitCode).toBe(0);
    // grep -c counts matching LINES (schema+data mentions), not occurrences.
    expect(Number(dumpResult.output.trim().split('\n').at(-1))).toBeGreaterThanOrEqual(1);

    // Restore into a fresh database on the same container.
    const restore = await harness.pgContainer.exec([
      'sh',
      '-c',
      'createdb -U test restore_test 2>/dev/null; pg_dump -U test -d test --no-owner --no-privileges | psql -U test -d restore_test -q',
    ]);
    expect(restore.exitCode).toBe(0);

    // Integrity checks against the restored database.
    const restoreHost = new URL(harness.databaseUrl.replace(/^postgres:\/\//, 'postgres://'));
    restoreHost.pathname = '/restore_test';
    const restoredDb = createDb(restoreHost.toString());
    await runMigrations(restoredDb); // no-op at head

    const restoredSessions = (await restoredDb.execute(
      sql`select id, title from voice_sessions`,
    )) as unknown as Array<{ id: string; title: string }>;
    expect(restoredSessions).toHaveLength(1);
    expect(restoredSessions[0]!.id).toBe(voiceSessionId);

    const restoredNotes = (await restoredDb.execute(
      sql`select markdown from notes where voice_session_id = ${voiceSessionId}`,
    )) as unknown as Array<{ markdown: string }>;
    expect(restoredNotes).toHaveLength(1);
    expect(restoredNotes[0]!.markdown).toContain('Overview');

    // Media volume unchanged: storage keys still resolve.
    const restoredRecordings = (await restoredDb.execute(
      sql`select storage_key from recordings where voice_session_id = ${voiceSessionId}`,
    )) as unknown as Array<{ storage_key: string }>;
    expect(restoredRecordings).toHaveLength(1);
    const store = new LocalMediaStore(harness.mediaRoot);
    expect(await store.stat(restoredRecordings[0]!.storage_key)).not.toBeNull();

    // Ownership integrity.
    const orphanSessions = (await restoredDb.execute(
      sql`select count(*)::int as count from voice_sessions vs left join workspaces w on w.id = vs.workspace_id where w.id is null`,
    )) as unknown as Array<{ count: number }>;
    expect(orphanSessions[0]!.count).toBe(0);

    // Housekeeping converges against restored data.
    expect(await pruneExpiredUploadSessions(restoredDb, store)).toBe(0);

    // Cleanup.
    await harness.pgContainer.exec(['sh', '-c', 'dropdb -U test --if-exists restore_test']);
    const restoredEnd = (restoredDb as unknown as { $client: { end: () => Promise<void> } }).$client;
    await restoredEnd.end();
  });

  it('expired upload sessions sweep runs idempotently', async () => {
    await authed();
    expect(await pruneExpiredUploadSessions(harness.db, harness.mediaStore)).toBe(0);
    expect(await pruneExpiredUploadSessions(harness.db, harness.mediaStore)).toBe(0);
  });

  it('missing media is detected via the store stat path', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);
    const rows = (await harness.db.execute(
      sql`select storage_key from recordings where voice_session_id = ${voiceSessionId}`,
    )) as unknown as Array<{ storage_key: string }>;
    const key = rows[0]!.storage_key;
    await harness.mediaStore.delete(key);
    expect(await harness.mediaStore.stat(key)).toBeNull();
  });
});
