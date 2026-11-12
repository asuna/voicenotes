import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, createCredentialCipher, createPasswordHasher, loadEnv } from '@voicenotes/api';
import { recordings, voiceSessions } from '@voicenotes/db';
import { newId } from '@voicenotes/domain';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

let harness: ApiHarness;

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

async function authedClient(options: { withProvider?: boolean } = {}) {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed in setup');
  const workspaceId = ((await init.json()) as { workspace: { id: string } }).workspace.id;
  if (options.withProvider !== false) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error('provider config failed in setup');
  }
  return { client, workspaceId };
}

async function makeFixture(format: 'wav' | 'mp3' | 'mp4', seconds = 1): Promise<{ buffer: Buffer; name: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, `fixture.${format}`);
  const args: string[] = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:a',
    format === 'wav' ? 'pcm_s16le' : format === 'mp3' ? 'libmp3lame' : 'aac',
    path,
  ];
  await execFileAsync('ffmpeg', args, { timeout: 60_000 });
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  return { buffer, name: `meeting-recording.${format}` };
}

function multipartBody(
  file: { buffer: Buffer; name: string },
  options: Record<string, unknown>,
): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.buffer)]), file.name);
  form.append('options', JSON.stringify(options));
  return form;
}

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

describe('upload and first recording (full-app seam)', () => {
  it('refuses uploads while no transcription provider is configured', async () => {
    const { client } = await authedClient({ withProvider: false });
    const fixture = await makeFixture('wav');
    const raw = await fetch(`${harness.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader(client),
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: multipartBody(fixture, {}),
    });
    expect(raw.status).toBe(409);
    expect((await errorOf(raw)).code).toBe('provider_not_configured');
  });

  it('accepts a valid audio upload, creating a workspace-scoped session and recording', async () => {
    const { client } = await authedClient();
    const fixture = await makeFixture('wav', 1);
    const raw = await fetch(`${harness.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader(client),
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: multipartBody(fixture, {
        transcriptLanguage: 'auto',
        speakerMode: 'on',
        expectedSpeakers: 2,
        noteLanguage: 'zh',
        autoNote: true,
      }),
    });
    expect(raw.status).toBe(201);
    const body = (await raw.json()) as {
      voiceSessionId: string;
      recordingId: string;
      title: string;
      durationMs: number;
    };
    expect(body.title).toBe('meeting-recording');
    expect(body.durationMs).toBeGreaterThan(500);
    expect(JSON.stringify(body)).not.toMatch(/storageKey|storage_key/);

    // List shows the session with status uploaded.
    const list = await client.get('/api/sessions');
    const listBody = (await list.json()) as {
      sessions: Array<{ id: string; title: string; status: string; durationMs: number }>;
    };
    expect(listBody.sessions).toHaveLength(1);
    expect(listBody.sessions[0]).toMatchObject({ id: body.voiceSessionId });
    expect(['uploaded', 'queued_transcription', 'transcribing', 'completed']).toContain(listBody.sessions[0]!.status);
    expect(listBody.sessions[0]!.durationMs).toBe(body.durationMs);

    // Detail exposes recording metadata and processing settings, not storage keys.
    const detail = await client.get(`/api/sessions/${body.voiceSessionId}`);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      session: Record<string, unknown>;
      recording: Record<string, unknown>;
    };
    expect(detailBody.session).toMatchObject({
      id: body.voiceSessionId,
      speakerMode: 'on',
      expectedSpeakers: 2,
      noteLanguage: 'zh',
      autoNote: true,
    });
    expect(detailBody.recording).toMatchObject({
      mediaFormat: 'wav',
      originalFilename: 'meeting-recording.wav',
    });
    expect(JSON.stringify(detailBody)).not.toMatch(/storageKey|storage_key/);

    // The stored object really exists behind its opaque key.
    const rows = await harness.db
      .select({ storageKey: recordings.storageKey })
      .from(recordings);
    expect(rows).toHaveLength(1);
    const storageKey = rows[0]!.storageKey;
    expect(await harness.mediaStore.stat(storageKey)).not.toBeNull();
  });

  it('accepts an mp3 without an ID3 header (raw MPEG frames)', async () => {
    const { client } = await authedClient();
    const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
    const path = join(dir, 'raw.mp3');
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:a',
        'libmp3lame',
        '-id3v2_version',
        '0',
        '-map_metadata',
        '-1',
        path,
      ],
      { timeout: 60_000 },
    );
    const { readFile } = await import('node:fs/promises');
    const buffer = await readFile(path);
    await rm(dir, { recursive: true, force: true });
    expect(buffer[0]).toBe(0xff); // raw MPEG frame sync, no ID3

    const raw = await fetch(`${harness.baseUrl}/api/uploads/sessions`, {
      method: 'POST',
      headers: {
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
        'x-csrf-token': client.getCookie('vn_csrf')!,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ filename: 'raw-audio.mp3', sizeBytes: buffer.length }),
    });
    const { id } = (await raw.json()) as { id: string };
    const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: new Uint8Array(buffer),
    });
    expect(part.status).toBe(200);
    const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
    expect(complete.status).toBe(201);
    const list = (await (await client.get('/api/sessions')).json()) as {
      sessions: Array<{ mediaFormat: string }>;
    };
    expect(list.sessions[0]!.mediaFormat).toBe('mp3');
  });

  it('accepts a video upload by its audio track metadata', async () => {
    const { client } = await authedClient();
    const fixture = await makeFixture('mp4', 1);
    const raw = await fetch(`${harness.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader(client),
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: multipartBody(fixture, {}),
    });
    expect(raw.status).toBe(201);
    const detailList = (await (await client.get('/api/sessions')).json()) as {
      sessions: Array<{ mediaFormat: string }>;
    };
    expect(detailList.sessions[0]!.mediaFormat).toBe('mp4');
  });

  it('rejects files whose bytes are not supported media, whatever the extension claims', async () => {
    const { client } = await authedClient();
    const raw = await fetch(`${harness.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader(client),
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: multipartBody({ buffer: Buffer.from('this is definitely not audio'), name: 'song.mp3' }, {}),
    });
    expect(raw.status).toBe(400);
    expect((await errorOf(raw)).code).toBe('media_unsupported');

    // Corrupt container with a plausible header fails at probe time.
    const head = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt ')]);
    const junk = Buffer.concat([head, Buffer.from('nonsense-not-a-pcm-file')]);
    const corrupt = await fetch(`${harness.baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        cookie: cookieHeader(client),
        'x-csrf-token': client.getCookie('vn_csrf')!,
      },
      body: multipartBody({ buffer: junk, name: 'broken.wav' }, {}),
    });
    expect(corrupt.status).toBe(400);
    expect((await errorOf(corrupt)).code).toBe('media_corrupt');

    // No voice session was created by the failed uploads.
    const list = (await (await client.get('/api/sessions')).json()) as {
      sessions: unknown[];
    };
    expect(list.sessions).toHaveLength(0);
  });

  it('hides other workspaces: sessions are only visible within their own workspace', async () => {
    const { client } = await authedClient();

    // Provision a distinct User so the foreign Workspace is a valid Personal Workspace.
    const provisioned = await client.post('/api/ops/users', {
      email: 'foreign@example.com',
      displayName: 'Foreign User',
      password: 'another-correct-password',
    });
    expect(provisioned.status).toBe(201);
    const { user, workspace } = (await provisioned.json()) as {
      user: { id: string };
      workspace: { id: string };
    };
    const foreignSessionId = newId();
    await harness.db.insert(voiceSessions).values({
      id: foreignSessionId,
      workspaceId: workspace.id,
      createdBy: user.id,
      title: 'foreign session',
    });
    await harness.db.insert(recordings).values({
      id: newId(),
      voiceSessionId: foreignSessionId,
      workspaceId: workspace.id,
      storageKey: 'AAAArecorddoesnotexist000000',
      originalFilename: 'foreign.wav',
      mediaFormat: 'wav',
      sizeBytes: 1,
      durationMs: 1,
      checksumSha256: 'x',
    });
    // Not in the list.
    const list = (await (await client.get('/api/sessions')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(list.sessions.find((session) => session.id === foreignSessionId)).toBeUndefined();

    // Not by direct ID either.
    const detail = await client.get(`/api/sessions/${foreignSessionId}`);
    expect(detail.status).toBe(404);
    expect((await errorOf(detail)).code).toBe('not_found');
  });

  it('requires authentication for uploads and session reads', async () => {
    await authedClient(); // initialize the instance first
    const anonymous = harness.newClient();
    const sessions = await anonymous.get('/api/sessions');
    expect(sessions.status).toBe(401);
    const detail = await anonymous.get(`/api/sessions/${newId()}`);
    expect(detail.status).toBe(401);
  });

  it('enforces the configured upload size limit with a stable error', async () => {
    // Small-limit app on top of the same backend proves the limit is enforced.
    const limitedEnv = loadEnv({
      ...envSource(harness),
      VN_MAX_UPLOAD_BYTES: '2000',
      PORT: '0',
    });
    const app = await buildApp({
      env: limitedEnv,
      db: harness.db,
      redis: harness.redis,
      hasher: createPasswordHasher(),
      cipher: harness.cipher,
      mediaStore: harness.mediaStore,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const limitedBase = `http://127.0.0.1:${address.port}`;

    try {
      const { client } = await authedClient();
      const fixture = await makeFixture('wav', 1);
      const raw = await fetch(`${limitedBase}/api/uploads`, {
        method: 'POST',
        headers: {
          cookie: cookieHeader(client),
          'x-csrf-token': client.getCookie('vn_csrf')!,
        },
        body: multipartBody(fixture, {}),
      });
      expect(raw.status).toBe(400);
      expect((await errorOf(raw)).code).toBe('media_too_large');

      // Failed uploads leave no voice session behind.
      const list = (await (await client.get('/api/sessions')).json()) as {
        sessions: unknown[];
      };
      expect(list.sessions).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('returns 404 (not 500) for a malformed session id', async () => {
    const { client } = await authedClient({ withProvider: false });
    const detail = await client.get('/api/sessions/not-a-uuid');
    expect(detail.status).toBe(404);
    expect((await errorOf(detail)).code).toBe('not_found');
  });

  function envSource(h: ApiHarness): Record<string, string> {
    return {
      DATABASE_URL: h.databaseUrl,
      REDIS_URL: h.redisUrl,
      HOST: '127.0.0.1',
      MEDIA_ROOT: h.mediaRoot,
      VN_COOKIE_SECURE: 'false',
      VN_TRUST_PROXY: 'false',
      NODE_ENV: 'test',
    };
  }
});

function cookieHeader(client: { getCookie(name: string): string | undefined }): string {
  const session = client.getCookie('vn_session');
  const csrf = client.getCookie('vn_csrf');
  return `vn_session=${session}; vn_csrf=${csrf}`;
}
