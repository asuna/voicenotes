import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uploadSessions } from '@voicenotes/db';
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
  const save = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability: 'transcription',
    provider: 'openai',
    model: 'whisper-1',
    baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    credential: 'good-key',
  });
  if (save.status !== 200) throw new Error('provider config failed');
  return client;
}

async function makeWav(seconds = 1): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  return buffer;
}

async function openSession(client: ReturnType<typeof harness.newClient>, buffer: Buffer) {
  const created = await client.post('/api/uploads/sessions', {
    filename: 'resumable-meeting.wav',
    sizeBytes: buffer.length,
    options: { transcriptLanguage: 'auto', speakerMode: 'auto', autoNote: true },
  });
  expect(created.status).toBe(201);
  const body = (await created.json()) as { id: string; chunkSize: number; receivedBytes: number };
  return body;
}

function chunkHeader(client: ReturnType<typeof harness.newClient>) {
  return {
    cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
    'x-csrf-token': client.getCookie('vn_csrf')!,
  };
}

async function putPart(
  sessionId: string,
  offset: number,
  bytes: Buffer,
  client: ReturnType<typeof harness.newClient>,
): Promise<Response> {
  return fetch(`${harness.baseUrl}/api/uploads/sessions/${sessionId}/parts?offset=${offset}`, {
    method: 'PUT',
    headers: { ...chunkHeader(client), 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });
}

describe('resumable uploads (full-app seam)', () => {
  it('creates sessions, resumes from queried progress, and completes idempotently', async () => {
    const client = await authed();
    const buffer = await makeWav(1);
    const session = await openSession(client, buffer);
    expect(session.chunkSize).toBeGreaterThan(1024);
    expect(session.receivedBytes).toBe(0);

    const mid = Math.floor(buffer.length / 2);
    const first = await putPart(session.id, 0, buffer.subarray(0, mid), client);
    expect(first.status).toBe(200);
    expect(((await first.json()) as { storedBytes: number }).storedBytes).toBe(mid);

    // Simulate a refresh: query progress, then continue from receivedBytes.
    const progress = await client.get(`/api/uploads/sessions/${session.id}`);
    const progressBody = (await progress.json()) as { receivedBytes: number; status: string };
    expect(progressBody.status).toBe('open');
    expect(progressBody.receivedBytes).toBe(mid);

    const second = await putPart(session.id, mid, buffer.subarray(mid), client);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { storedBytes: number }).storedBytes).toBe(buffer.length);

    // Re-delivering the final part is idempotent.
    const duplicate = await putPart(session.id, mid, buffer.subarray(mid), client);
    expect(((await duplicate.json()) as { duplicate: boolean }).duplicate).toBe(true);

    const complete = await client.post(`/api/uploads/sessions/${session.id}/complete`, {});
    expect(complete.status).toBe(201);
    const completed = (await complete.json()) as { voiceSessionId: string; title: string };
    expect(completed.title).toBe('resumable-meeting');

    // Repeat completion returns the same session; no duplicate rows.
    const again = await client.post(`/api/uploads/sessions/${session.id}/complete`, {});
    expect(again.status).toBe(201);
    expect(((await again.json()) as { voiceSessionId: string }).voiceSessionId).toBe(completed.voiceSessionId);
    const sessionRows = await harness.db.select().from(uploadSessions).where(eq(uploadSessions.id, session.id));
    expect(sessionRows[0]!.status).toBe('completed');
    expect(sessionRows[0]!.completedVoiceSessionId).toBe(completed.voiceSessionId);

    // The stored object matches the original bytes byte-for-byte.
    const keyRows = await harness.db
      .select({ storageKey: uploadSessions.storageKey })
      .from(uploadSessions)
      .where(eq(uploadSessions.id, session.id));
    const stream = await harness.mediaStore.read(keyRows[0]!.storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(buffer)).toBe(true);
  });

  it('rejects gaps and conflicting duplicate parts', async () => {
    const client = await authed();
    const session = await openSession(client, Buffer.alloc(100));

    const gap = await putPart(session.id, 50, Buffer.alloc(10), client);
    expect(gap.status).toBe(409);
    expect((await errorOf(gap)).code).toBe('conflict');

    await putPart(session.id, 0, Buffer.alloc(10, 1), client);
    const conflict = await putPart(session.id, 0, Buffer.alloc(10, 2), client);
    expect(conflict.status).toBe(409);
  });

  it('verifies declared size and client checksum, keeping the session open on mismatch', async () => {
    const client = await authed();
    const buffer = await makeWav(1);
    const session = await openSession(client, buffer);
    await putPart(session.id, 0, buffer, client);

    // Declared size mismatch (session was created with the true size; simulate
    // by completing after removing trailing bytes from the store).
    const rows = await harness.db
      .select({ storageKey: uploadSessions.storageKey })
      .from(uploadSessions)
      .where(eq(uploadSessions.id, session.id));
    const storageKey = rows[0]!.storageKey;
    await harness.mediaStore.appendPart(storageKey, Buffer.alloc(10, 9), buffer.length);

    const sizeFail = await client.post(`/api/uploads/sessions/${session.id}/complete`, {});
    expect(sizeFail.status).toBe(400);
    expect((await errorOf(sizeFail)).code).toBe('media_size_mismatch');

    // Fix the store; wrong checksum fails; right checksum completes.
    await harness.mediaStore.delete(storageKey);
    await putPart(session.id, 0, buffer, client);
    const wrongSum = createHash('sha256').update(Buffer.from('nope')).digest('hex');
    const checksumFail = await client.post(`/api/uploads/sessions/${session.id}/complete`, {
      checksum: wrongSum,
    });
    expect(checksumFail.status).toBe(400);
    expect((await errorOf(checksumFail)).code).toBe('checksum_mismatch');

    const stillOpen = (await (await client.get(`/api/uploads/sessions/${session.id}`)).json()) as {
      status: string;
    };
    expect(stillOpen.status).toBe('open');

    const ok = await client.post(`/api/uploads/sessions/${session.id}/complete`, {
      checksum: createHash('sha256').update(buffer).digest('hex'),
    });
    expect(ok.status).toBe(201);
  });

  it('cancels sessions: parts are refused afterwards and stored bytes are removed', async () => {
    const client = await authed();
    const session = await openSession(client, Buffer.alloc(10));
    await putPart(session.id, 0, Buffer.alloc(5, 7), client);

    const rows = await harness.db
      .select({ storageKey: uploadSessions.storageKey })
      .from(uploadSessions)
      .where(eq(uploadSessions.id, session.id));
    const storageKey = rows[0]!.storageKey;
    expect(await harness.mediaStore.stat(storageKey)).not.toBeNull();

    const cancel = await client.post(`/api/uploads/sessions/${session.id}/cancel`, {});
    expect(cancel.status).toBe(200);

    expect(await harness.mediaStore.stat(storageKey)).toBeNull();

    const latePart = await putPart(session.id, 0, Buffer.alloc(3, 1), client);
    expect(latePart.status).toBe(409);
    expect((await errorOf(latePart)).code).toBe('upload_session_not_open');

    const repeatCancel = await client.post(`/api/uploads/sessions/${session.id}/cancel`, {});
    expect(repeatCancel.status).toBe(200);
  });

  it('expires stale sessions lazily and through the worker sweep', async () => {
    const client = await authed();
    const session = await openSession(client, Buffer.alloc(10));
    await putPart(session.id, 0, Buffer.alloc(10, 3), client);
    const rows = await harness.db
      .select({ storageKey: uploadSessions.storageKey })
      .from(uploadSessions)
      .where(eq(uploadSessions.id, session.id));
    const storageKey = rows[0]!.storageKey;

    // Backdate the expiry.
    await harness.db
      .update(uploadSessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(uploadSessions.id, session.id));

    const part = await putPart(session.id, 10, Buffer.alloc(5, 1), client);
    expect(part.status).toBe(410);
    expect((await errorOf(part)).code).toBe('upload_session_expired');

    // Worker sweep deletes bytes and marks the session expired.
    const { pruneExpiredUploadSessions } = await import('@voicenotes/db');
    const pruned = await pruneExpiredUploadSessions(harness.db, harness.mediaStore);
    expect(pruned).toBeGreaterThanOrEqual(1);
    expect(await harness.mediaStore.stat(storageKey)).toBeNull();
    const status = (await (await client.get(`/api/uploads/sessions/${session.id}`)).json()) as {
      status: string;
    };
    expect(status.status).toBe('expired');
  });

  it('requires authentication for all session endpoints', async () => {
    await authed();
    const anonymous = harness.newClient();
    await anonymous.primeCsrf(); // anonymous but CSRF-primed, like a fresh browser
    const created = await anonymous.post('/api/uploads/sessions', { filename: 'x.wav' });
    expect(created.status).toBe(401);
    const progress = await anonymous.get(`/api/uploads/sessions/${'0'.repeat(8)}`);
    expect(progress.status).toBe(401);
  });
});
