import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildApp,
  closeRedis,
  createCredentialCipher,
  createPasswordHasher,
  createRedis,
  loadEnv,
} from '@voicenotes/api';
import { createProcessingWorker } from '@voicenotes/api/processing';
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

describe('compose restart resilience (full-app seam)', () => {
  it('authoritative state, sessions, and media survive a stateless-service restart', async () => {
    // 1. First boot: init + upload + complete pipeline.
    const client1 = harness.newClient();
    await client1.primeCsrf();
    const init = await client1.post('/api/instance/init', OWNER);
    expect(init.status).toBe(201);
    for (const capability of ['transcription', 'summary'] as const) {
      await client1.put('/api/settings/provider-configs', {
        scope: 'instance',
        capability,
        provider: 'openai',
        model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
        baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
        credential: 'good-key',
      });
    }

    const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
    const path = join(dir, 'fixture.wav');
    await execFileAsync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
      { timeout: 60_000 },
    );
    const buffer = await readFile(path);
    await rm(dir, { recursive: true, force: true });
    const created = await client1.post('/api/uploads/sessions', {
      filename: 'restart-meeting.wav',
      sizeBytes: buffer.length,
      options: { autoNote: true },
    });
    const { id } = (await created.json()) as { id: string };
    await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        cookie: `vn_session=${client1.getCookie('vn_session')}; vn_csrf=${client1.getCookie('vn_csrf')}`,
        'x-csrf-token': client1.getCookie('vn_csrf')!,
      },
      body: new Uint8Array(buffer),
    });
    const complete = await client1.post(`/api/uploads/sessions/${id}/complete`, {});
    const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

    // Wait for the full pipeline (transcription + auto-note) BEFORE restarting.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const detail = await client1.get(`/api/sessions/${voiceSessionId}`);
      const body = (await detail.json()) as { session: { status: string }; note: unknown };
      if (body.session.status === 'completed' && body.note !== null) break;
      if (Date.now() > deadline) throw new Error(`pipeline stalled: ${body.session.status}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    // 2. Simulate a compose restart: tear down API + worker, rebuild them
    // against the SAME Postgres/Redis/media. Only stateless services restart.
    await harness.app.close();
    const redis2 = createRedis(harness.redisUrl);
    const cipher = harness.cipher;
    const app2 = await buildApp({
      env: harness.env,
      db: harness.db,
      redis: redis2,
      hasher: createPasswordHasher(),
      cipher,
      mediaStore: harness.mediaStore,
      processingQueue: harness.processingQueue,
    });
    await app2.listen({ port: 0, host: '127.0.0.1' });
    const address = app2.server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const app2Url = `http://127.0.0.1:${address.port}`;
    const worker2 = createProcessingWorker(
      { db: harness.db, mediaStore: harness.mediaStore, cipher },
      harness.redisUrl,
    );

    try {
      // 3. Session cookie survives (sessions live in Postgres). The ApiClient
      // is recreated against the restarted app's port with the same cookie.
      const { ApiClient } = await import('@voicenotes/testing');
      const client1Restarted = new ApiClient(app2Url);
      client1Restarted.setCookie('vn_session', client1.getCookie('vn_session')!);
      const me = await client1Restarted.get('/api/auth/me');
      expect(me.status).toBe(200);

      // 4. A fresh login on the restarted API works.
      const { ApiClient: TestApiClient } = await import('@voicenotes/testing');
      const client2 = new TestApiClient(app2Url);
      // prime csrf via the restarted app
      await client2.get('/api/instance/status');
      const csrfCookie = 'placeholder';
      void csrfCookie;
      const statusResp = await fetch(`${app2Url}/api/instance/status`);
      const setCookies = statusResp.headers.getSetCookie();
      for (const raw of setCookies) {
        const pair = raw.split(';')[0]!;
        const eq = pair.indexOf('=');
        client2.setCookie(pair.slice(0, eq), pair.slice(eq + 1));
      }
      const csrf = client2.getCookie('vn_csrf') ?? '';
      const login = await fetch(`${app2Url}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: client2.getCookie('vn_session') ? `vn_session=${client2.getCookie('vn_session')}; vn_csrf=${csrf}` : `vn_csrf=${csrf}`,
          'x-csrf-token': csrf,
        },
        body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
      });
      expect(login.status).toBe(200);
      const loginSetCookies = login.headers.getSetCookie();
      for (const raw of loginSetCookies) {
        const pair = raw.split(';')[0]!;
        const eq = pair.indexOf('=');
        client2.setCookie(pair.slice(0, eq), pair.slice(eq + 1));
      }

      // 5. The uploaded session + note are still readable; media still plays.
      const detailResp = await fetch(`${app2Url}/api/sessions/${voiceSessionId}`, {
        headers: { cookie: `vn_session=${client2.getCookie('vn_session')}` },
      });
      expect(detailResp.status).toBe(200);
      const detail = { status: 200, json: async () => await detailResp.json() };
      expect(detail.status).toBe(200);
      const detailBody = (await detail.json()) as {
        note: unknown;
        recording: { originalFilename: string };
      };
      expect(detailBody.note).not.toBeNull();
      expect(detailBody.recording.originalFilename).toBe('restart-meeting.wav');

      const media = await fetch(`${app2Url}/api/sessions/${voiceSessionId}/recording`, {
        headers: { cookie: `vn_session=${client2.getCookie('vn_session')}` },
      });
      expect(media.status).toBe(200);
      const bytes = new Uint8Array(await media.arrayBuffer());
      expect(bytes.length).toBe(buffer.length);
    } finally {
      await app2.close();
      await worker2.close();
      await closeRedis(redis2);
    }
  });
});
