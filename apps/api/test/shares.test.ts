import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { shares } from '@voicenotes/db';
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

async function authedWithSessionAndNote() {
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
    filename: 'share-meeting.wav',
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
    if (body.session.status === 'completed' && body.note !== null) break;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { client, voiceSessionId };
}

async function sessionWithNote(_client: ReturnType<typeof harness.newClient>): Promise<string> {
  // Alias: authedWithSessionAndNote already waits for the note.
  const { voiceSessionId } = await authedWithSessionAndNote();
  return voiceSessionId;
}

async function createShare(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  options: { includeTranscript?: boolean; includeAudio?: boolean; password?: string; expiresAt?: string },
) {
  const response = await client.post(`/api/sessions/${voiceSessionId}/shares`, options);
  expect(response.status).toBe(201);
  return (await response.json()) as { shareId: string; urlToken: string };
}

function readShare(shareId: string, urlToken: string, extra?: Record<string, string>) {
  const params = new URLSearchParams({ token: urlToken, ...(extra ?? {}) });
  return fetch(`${harness.baseUrl}/api/public/shares/${shareId}?${params}`);
}

function readAudio(shareId: string, urlToken: string, extra?: Record<string, string>, range?: string) {
  const params = new URLSearchParams({ token: urlToken, ...(extra ?? {}) });
  return fetch(`${harness.baseUrl}/api/public/shares/${shareId}/audio?${params}`, {
    headers: range ? { range } : {},
  });
}

describe('controlled shares (full-app seam)', () => {
  it('publishes the note minimally; transcript only when explicitly included; recording never', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();

    const minimal = await createShare(client, voiceSessionId, {});
    const read = await readShare(minimal.shareId, minimal.urlToken);
    expect(read.status).toBe(200);
    expect(read.headers.get('x-robots-tag')).toContain('noindex');
    const body = (await read.json()) as {
      note: { title: string; markdown: string } | null;
      transcript?: unknown;
    };
    expect(body.note).not.toBeNull();
    expect(body.note!.markdown).toContain('Overview');
    expect(body.transcript ?? null).toBeNull();

    // With transcript included.
    const withTranscript = await createShare(client, voiceSessionId, { includeTranscript: true });
    const read2 = await readShare(withTranscript.shareId, withTranscript.urlToken);
    const body2 = (await read2.json()) as { transcript: { segments: unknown[] } | null };
    expect(body2.transcript).not.toBeNull();
    expect(body2.transcript!.segments.length).toBeGreaterThan(0);

    // Shares list for the owner: counts + independent entries.
    const list = await client.get(`/api/sessions/${voiceSessionId}/shares`);
    const listBody = (await list.json()) as { shares: Array<{ id: string; accessCount: number }> };
    expect(listBody.shares).toHaveLength(2);
    expect(listBody.shares.every((share) => !share.hasPassword)).toBe(true);
    // Access counted.
    expect(listBody.shares.some((share) => share.accessCount >= 1)).toBe(true);
  });

  it('lets the owner copy a share link again from the session share list', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const share = await createShare(client, voiceSessionId, {});

    const list = await client.get(`/api/sessions/${voiceSessionId}/shares`);
    const body = (await list.json()) as { shares: Array<{ id: string; urlToken: string | null }> };
    const row = body.shares.find((item) => item.id === share.shareId)!;
    // Same composite token the creation response returned, so the copied link
    // opens the share exactly like the one shown once at creation.
    expect(row.urlToken).toBe(share.urlToken);
    expect((await readShare(share.shareId, row.urlToken!)).status).toBe(200);

    // A share from before links were re-displayable has no stored token and
    // simply offers no link — the whole list still answers.
    await harness.db.update(shares).set({ tokenCipher: null }).where(eq(shares.id, share.shareId));
    const legacy = (await (await client.get(`/api/sessions/${voiceSessionId}/shares`)).json()) as {
      shares: Array<{ id: string; urlToken: string | null }>;
    };
    expect(legacy.shares.find((item) => item.id === share.shareId)!.urlToken).toBeNull();

    // The token is owner-only: a public read never echoes it.
    const publicRead = await readShare(share.shareId, row.urlToken!);
    expect(JSON.stringify(await publicRead.json())).not.toContain(row.urlToken!);
  });

  it('password protects shares: wrong password rejected, right password unlocks', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const share = await createShare(client, voiceSessionId, { password: 'share-pass-123' });

    const noPassword = await readShare(share.shareId, share.urlToken);
    expect(noPassword.status).toBe(401);
    expect((await errorOf(noPassword)).details).toMatchObject({ passwordRequired: true });

    const wrong = await readShare(share.shareId, share.urlToken, { password: 'wrong' });
    expect(wrong.status).toBe(403);
    expect((await errorOf(wrong)).code).toBe('invalid_credentials');

    const right = await readShare(share.shareId, share.urlToken, { password: 'share-pass-123' });
    expect(right.status).toBe(200);
  });

  it('revokes and expires shares; revoked/expired links stop working', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const revocable = await createShare(client, voiceSessionId, {});
    const expiring = await createShare(client, voiceSessionId, {
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });

    expect((await readShare(expiring.shareId, expiring.urlToken)).status).toBe(404);

    expect((await readShare(revocable.shareId, revocable.urlToken)).status).toBe(200);
    const revoke = await client.post(`/api/shares/${revocable.shareId}/revoke`, {});
    expect(revoke.status).toBe(200);
    expect((await readShare(revocable.shareId, revocable.urlToken)).status).toBe(404);

    // Invalid token rejected even with a valid share id.
    const badToken = await readShare(revocable.shareId, 'totally-invalid-token-value-123456');
    expect(badToken.status).toBe(404);
  });

  it('multiple independent shares per note; unknown share ids 404', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const a = await createShare(client, voiceSessionId, {});
    const b = await createShare(client, voiceSessionId, { includeTranscript: true });
    expect(a.urlToken).not.toBe(b.urlToken);

    expect((await readShare(a.shareId, a.urlToken)).status).toBe(200);
    expect((await readShare(b.shareId, b.urlToken)).status).toBe(200);

    // Revoking a does not affect b.
    await client.post(`/api/shares/${a.shareId}/revoke`, {});
    expect((await readShare(a.shareId, a.urlToken)).status).toBe(404);
    expect((await readShare(b.shareId, b.urlToken)).status).toBe(200);

    const unknown = await readShare('99999999-9999-7999-8999-999999999999', 'whatever-token-1234567890');
    expect(unknown.status).toBe(404);
  });

  it('exports a shared transcript as Markdown, text, PDF, Word, and SRT', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const share = await createShare(client, voiceSessionId, { includeTranscript: true });

    for (const format of ['md', 'txt', 'pdf', 'docx', 'srt'] as const) {
      const response = await readShare(share.shareId, share.urlToken, { format });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-disposition')).toContain(`transcript.${format}`);
      if (format === 'md' || format === 'txt' || format === 'srt') {
        const text = await response.text();
        expect(text.length).toBeGreaterThan(0);
        if (format === 'md') expect(text).toContain('# Transcript');
        if (format === 'srt') expect(text).toMatch(/1\n\d{2}:\d{2}:\d{2},\d{3} -->/);
      } else {
        const bytes = Buffer.from(await response.arrayBuffer());
        expect(bytes.subarray(0, format === 'pdf' ? 5 : 2).toString('latin1')).toBe(format === 'pdf' ? '%PDF-' : 'PK');
      }
    }
  });

  it('updates share audio access after creation', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const share = await createShare(client, voiceSessionId, { includeTranscript: true });
    expect((await readAudio(share.shareId, share.urlToken)).status).toBe(404);

    const on = await client.patch(`/api/shares/${share.shareId}`, { includeAudio: true });
    expect(on.status).toBe(200);
    const onBody = (await on.json()) as { includeAudio: boolean };
    expect(onBody.includeAudio).toBe(true);
    expect((await readAudio(share.shareId, share.urlToken)).status).toBe(200);

    const off = await client.patch(`/api/shares/${share.shareId}`, { includeAudio: false });
    expect(off.status).toBe(200);
    expect((await readAudio(share.shareId, share.urlToken)).status).toBe(404);

    // Revoked shares are no longer editable.
    await client.post(`/api/shares/${share.shareId}/revoke`, {});
    const revoked = await client.patch(`/api/shares/${share.shareId}`, { includeAudio: true });
    expect(revoked.status).toBe(404);

    // Unknown share id 404s.
    const missing = await client.patch('/api/shares/99999999-9999-7999-8999-999999999999', { includeAudio: true });
    expect(missing.status).toBe(404);
  });

  it('rate limits public share reads per share+ip', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();
    const share = await createShare(client, voiceSessionId, {});
    // Simulate 30 fast reads (mock IP is constant) — share_unlock limit is 30/5min.
    let lastStatus = 200;
    for (let i = 0; i < 32; i++) {
      lastStatus = (await readShare(share.shareId, share.urlToken)).status;
    }
    expect(lastStatus).toBe(429);
  });

  it('gates the recording behind an explicit include-audio option', async () => {
    const { client, voiceSessionId } = await authedWithSessionAndNote();

    // Default share: the audio endpoint answers 404 as if the share were unknown.
    const plain = await createShare(client, voiceSessionId, { includeTranscript: true });
    expect((await readAudio(plain.shareId, plain.urlToken)).status).toBe(404);

    // Owner list exposes the flag for both shares.
    const audio = await createShare(client, voiceSessionId, {
      includeTranscript: true,
      includeAudio: true,
    });
    const list = await client.get(`/api/sessions/${voiceSessionId}/shares`);
    const listBody = (await list.json()) as { shares: Array<{ id: string; includeAudio: boolean }> };
    expect(listBody.shares.find((share) => share.id === plain.shareId)?.includeAudio).toBe(false);
    expect(listBody.shares.find((share) => share.id === audio.shareId)?.includeAudio).toBe(true);

    // Opted-in share streams the recording with range support for seeking.
    const allowed = await readAudio(audio.shareId, audio.urlToken);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('content-type')).toBe('audio/wav');
    expect(allowed.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await allowed.arrayBuffer()).length).toBeGreaterThan(0);
    const ranged = await readAudio(audio.shareId, audio.urlToken, undefined, 'bytes=0-99');
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-range')).toMatch(/^bytes 0-99\//);

    // Password-protected audio follows the content unlock flow.
    const locked = await createShare(client, voiceSessionId, {
      includeTranscript: true,
      includeAudio: true,
      password: 'share-pass-123',
    });
    const noPassword = await readAudio(locked.shareId, locked.urlToken);
    expect(noPassword.status).toBe(401);
    expect((await errorOf(noPassword)).details).toMatchObject({ passwordRequired: true });
    const wrong = await readAudio(locked.shareId, locked.urlToken, { password: 'wrong' });
    expect(wrong.status).toBe(403);
    expect((await readAudio(locked.shareId, locked.urlToken, { password: 'share-pass-123' })).status).toBe(200);

    // Revoking kills audio access too.
    await client.post(`/api/shares/${audio.shareId}/revoke`, {});
    expect((await readAudio(audio.shareId, audio.urlToken)).status).toBe(404);
  });
});
