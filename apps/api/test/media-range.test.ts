import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';

let harness: ApiHarness;
const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };
import { join } from 'node:path';

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

async function authedWithSession() {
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

/** Uploads known bytes as a wav: magic header + padded payload. */
async function uploadBytes(client: ReturnType<typeof harness.newClient>, size: number): Promise<string> {
  const header = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt ')]);
  // A real container is required to complete; use a tiny real wav via ffmpeg.
  const { execFile } = await import('node:child_process');
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'vn-media-'));
  const path = join(dir, 'a.wav');
  await new Promise<void>((resolve, reject) =>
    execFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path], (error) =>
      error ? reject(error) : resolve(),
    ),
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  void header;
  void size;

  const created = await client.post('/api/uploads/sessions', {
    filename: 'range-test.wav',
    sizeBytes: buffer.length,
  });
  const { id } = (await created.json()) as { id: string };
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
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}


describe('authenticated media with Range support (full-app seam)', () => {
  it('serves the full recording and honors byte ranges', async () => {
    const client = await authedWithSession();
    const voiceSessionId = await uploadBytes(client);

    const full = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: { cookie: `vn_session=${client.getCookie('vn_session')}` },
    });
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    const fullBytes = new Uint8Array(await full.arrayBuffer());
    expect(fullBytes.length).toBeGreaterThan(1000);

    // Range: first 100 bytes.
    const head = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: { cookie: `vn_session=${client.getCookie('vn_session')}`, range: 'bytes=0-99' },
    });
    expect(head.status).toBe(206);
    expect(head.headers.get('content-range')).toBe(`bytes 0-99/${fullBytes.length}`);
    expect(new Uint8Array(await head.arrayBuffer()).length).toBe(100);

    // Range: a middle slice matches the full payload bytes.
    const middle = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: { cookie: `vn_session=${client.getCookie('vn_session')}`, range: 'bytes=100-199' },
    });
    expect(middle.status).toBe(206);
    const middleBytes = new Uint8Array(await middle.arrayBuffer());
    expect([...middleBytes.slice(0, 5)]).toEqual([...fullBytes.slice(100, 105)]);

    // Suffix range.
    const suffix = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: { cookie: `vn_session=${client.getCookie('vn_session')}`, range: 'bytes=-50' },
    });
    expect(suffix.status).toBe(206);
    expect(new Uint8Array(await suffix.arrayBuffer()).length).toBe(50);

    // Invalid range → 416 with the canonical content-range.
    const invalid = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: { cookie: `vn_session=${client.getCookie('vn_session')}`, range: `bytes=${fullBytes.length}-${fullBytes.length + 100}` },
    });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe(`bytes */${fullBytes.length}`);
  });

  it('hides recordings from anonymous callers and unknown sessions', async () => {
    const client = await authedWithSession();
    const voiceSessionId = await uploadBytes(client);

    const anonymous = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`);
    expect(anonymous.status).toBe(401);

    const unknown = await client.get('/api/sessions/00000000-0000-7000-8000-000000000000/recording');
    expect(unknown.status).toBe(404);
  });

  it('reports a distinct code when the media file is gone (moved volume)', async () => {
    const client = await authedWithSession();
    const voiceSessionId = await uploadBytes(client);

    // Remove the stored object but keep its recording row, like a deployment
    // whose media volume was replaced by an empty one.
    const { readdir, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const shards = await readdir(harness.mediaRoot, { withFileTypes: true });
    for (const shard of shards.filter((entry) => entry.isDirectory())) {
      const nested = join(harness.mediaRoot, shard.name);
      for (const inner of await readdir(nested, { withFileTypes: true })) {
        if (inner.isDirectory()) {
          for (const file of await readdir(join(nested, inner.name))) {
            await rm(join(nested, inner.name, file), { force: true });
          }
        }
      }
    }

    const response = await client.get(`/api/sessions/${voiceSessionId}/recording`);
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('recording_missing');
    expect(body.error.message).toMatch(/media:repair/);
  });

  it('serves a team-workspace recording for header-less browser requests', async () => {
    const client = await authedWithSession();

    // Personal workspace is the default; create a team workspace and switch.
    const created = await client.post('/api/workspaces', { name: 'Media Team' });
    expect(created.status).toBe(201);
    const teamId = ((await created.json()) as { id: string }).id;
    const teamHeaders = { 'x-workspace-id': teamId };

    // Upload inside the team workspace (client fetches do send the header).
    const { execFile } = await import('node:child_process');
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const dir = await mkdtemp(join(tmpdir(), 'vn-media-team-'));
    const path = join(dir, 'team.wav');
    await new Promise<void>((resolve, reject) =>
      execFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path], (error) =>
        error ? reject(error) : resolve(),
      ),
    );
    const buffer = await readFile(path);
    await rm(dir, { recursive: true, force: true });

    const uploadSession = await client.post(
      '/api/uploads/sessions',
      { filename: 'team.wav', sizeBytes: buffer.length },
      teamHeaders,
    );
    expect(uploadSession.status).toBe(201);
    const { id } = (await uploadSession.json()) as { id: string };
    const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
        'x-csrf-token': client.getCookie('vn_csrf')!,
        'x-workspace-id': teamId,
      },
      body: new Uint8Array(buffer),
    });
    expect(part.status).toBe(200);
    const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {}, teamHeaders);
    expect(complete.status).toBe(201);
    const voiceSessionId = ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;

    // <audio> and native downloads carry cookies only: the workspace cookie is
    // what keeps them in the team workspace. Without that fallback this 404s.
    const cookieOnly = await fetch(`${harness.baseUrl}/api/sessions/${voiceSessionId}/recording`, {
      headers: {
        cookie: `vn_session=${client.getCookie('vn_session')}; vn_ws=${teamId}`,
      },
    });
    expect(cookieOnly.status).toBe(200);

    // An explicit empty header opts out of the cookie: the default (personal)
    // workspace wins, so the team recording stays hidden.
    const optOut = await client.get(`/api/sessions/${voiceSessionId}/recording`, {
      'x-workspace-id': '',
    });
    expect(optOut.status).toBe(404);

    // A foreign workspace header still wins and must stay denied.
    const foreign = await client.post('/api/workspaces', { name: 'Other Team' });
    const foreignId = ((await foreign.json()) as { id: string }).id;
    const denied = await client.get(`/api/sessions/${voiceSessionId}/recording`, {
      'x-workspace-id': foreignId,
    });
    expect(denied.status).toBe(404);
  });
});
