import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notes } from '@voicenotes/db';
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

describe('OpenAI-compatible summary provider (full-app seam)', () => {
  it('generates the note through a compatible endpoint with identical semantics', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    const init = await client.post('/api/instance/init', OWNER);
    if (init.status !== 201) throw new Error('init failed');

    // Transcription via OpenAI; summary via a self-hosted compatible endpoint.
    for (const capability of ['transcription', 'summary'] as const) {
      const save = await client.put('/api/settings/provider-configs', {
        scope: 'instance',
        capability,
        provider: capability === 'summary' ? 'openai-compatible' : 'openai',
        model: capability === 'summary' ? 'local-model' : 'whisper-1',
        baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
        credential: 'good-key',
      });
      if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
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

    const created = await client.post('/api/uploads/sessions', {
      filename: 'compatible-meeting.wav',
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
    const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

    // Wait for the whole chain: transcript then note via the compatible provider.
    const deadline = Date.now() + 30_000;
    let body: { session: { status: string }; note: { provider: string; model: string } | null } | null = null;
    for (;;) {
      const detail = await client.get(`/api/sessions/${voiceSessionId}`);
      body = (await detail.json()) as typeof body;
      if (['completed', 'note_failed', 'transcription_failed'].includes(body!.session.status)) break;
      if (Date.now() > deadline) throw new Error(`pipeline stalled: ${body!.session.status}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    expect(body!.session.status).toBe('completed');
    expect(body!.note).not.toBeNull();
    expect(body!.note!.provider).toBe('openai-compatible');
    expect(body!.note!.model).toBe('local-model');

    // The compatible provider is visible to the user before generation.
    const effective = await client.get('/api/settings/effective');
    const effectiveBody = (await effective.json()) as {
      summary: { provider: string; baseUrl: string } | null;
    };
    expect(effectiveBody.summary).toMatchObject({
      provider: 'openai-compatible',
    });

    // Credential never appears anywhere in the config surface.
    const configResponse = await client.get('/api/settings/provider-configs?scope=instance');
    expect(await configResponse.text()).not.toContain('good-key');

    // Note row count stays unique per session.
    const rows = await harness.db.select().from(notes).where(eq(notes.voiceSessionId, voiceSessionId));
    expect(rows).toHaveLength(1);
  });

  it('validation distinguishes unreachable, auth, rate-limit, and malformed for compatible endpoints', async () => {
    const client = harness.newClient();
    await client.primeCsrf();
    await client.post('/api/instance/init', OWNER);

    const validate = async (baseUrl: string, credential = 'good-key') => {
      const response = await client.post('/api/settings/provider-configs/validate', {
        scope: 'instance',
        capability: 'summary',
        provider: 'openai-compatible',
        model: 'local-model',
        baseUrl,
        credential,
      });
      return (await response.json()) as { ok: boolean; reason?: string };
    };

    expect(await validate('http://127.0.0.1:9/compatible/v1')).toMatchObject({
      ok: false,
      reason: 'provider_unreachable',
    });
    expect(await validate(`${harness.mockProviders.baseUrl}/openai/v1`, 'bad-key')).toMatchObject({
      ok: false,
      reason: 'provider_auth_failed',
    });
    expect(
      await validate(`${harness.mockProviders.baseUrl}/ratelimited/openai/v1`),
    ).toMatchObject({ ok: false, reason: 'provider_rate_limited' });
    expect(
      await validate(`${harness.mockProviders.baseUrl}/malformed/openai/v1`),
    ).toMatchObject({ ok: false, reason: 'provider_malformed_response' });
    expect(
      await validate(`${harness.mockProviders.baseUrl}/wrongshape/openai/v1`),
    ).toMatchObject({ ok: false, reason: 'provider_malformed_response' });
  }, 30_000);
});
