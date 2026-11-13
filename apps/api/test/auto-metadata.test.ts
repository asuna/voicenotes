import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { voiceSessions } from '@voicenotes/db';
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

async function authed(options: { autoNote?: boolean } = {}) {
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
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}: ${save.status}`);
  }
  return client;
}

async function upload(client: ReturnType<typeof harness.newClient>, autoNote: boolean): Promise<string> {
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
    filename: 'quarterly-planning.wav',
    sizeBytes: buffer.length,
    options: { autoNote },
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
  if (complete.status !== 201) throw new Error(`upload complete failed: ${complete.status}`);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

type Detail = {
  session: { title: string };
  note: unknown;
  stages: Array<{ stage: string; status: string }>;
  transcript: {
    revision: number;
    segments: Array<{ speaker: string; speakerId: string | null }>;
  } | null;
};

async function waitFor(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  predicate: (detail: Detail) => boolean,
  timeoutMs = 30_000,
): Promise<Detail> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as Detail;
    if (predicate(body)) return body;
    if (Date.now() > deadline) throw new Error(`condition not met: ${JSON.stringify(body.stages)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const stageSucceeded = (stage: string) => (detail: Detail) =>
  detail.stages.find((entry) => entry.stage === stage)?.status === 'succeeded';

describe('auto-generated session metadata', () => {
  it('renames the session and names speakers from the summary call', async () => {
    const client = await authed();
    const voiceSessionId = await upload(client, true);
    const detail = await waitFor(client, voiceSessionId, (body) => body.note !== null);

    expect(detail.session.title).toBe('Meeting Notes');
    const speakers = detail.transcript!.segments.map((segment) => segment.speaker);
    expect(new Set(speakers)).toEqual(new Set(['Alex Chen', 'Robin']));

    const rows = await harness.db
      .select()
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    expect(rows[0]!.modelSuggestedTitle).toBe('Meeting Notes');
    expect(rows[0]!.titleEditedAt).toBeNull();
  });

  it('never overwrites a manual title when notes are generated later', async () => {
    const client = await authed();
    const voiceSessionId = await upload(client, false);
    await waitFor(client, voiceSessionId, stageSucceeded('transcription'));

    const rename = await client.patch(`/api/sessions/${voiceSessionId}`, { title: 'Q3 planning' });
    expect(rename.status).toBe(200);

    const generate = await client.post(`/api/sessions/${voiceSessionId}/stages/summary/generate`, {});
    expect(generate.status).toBe(202);
    const detail = await waitFor(client, voiceSessionId, (body) => body.note !== null);

    expect(detail.session.title).toBe('Q3 planning');
    const rows = await harness.db
      .select()
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    // The suggestion is still recorded for reference, it just does not win.
    expect(rows[0]!.modelSuggestedTitle).toBe('Meeting Notes');
    expect(rows[0]!.titleEditedAt).not.toBeNull();
  });

  it('keeps renaming speakers a human edit that later guesses cannot undo', async () => {
    const client = await authed();
    const voiceSessionId = await upload(client, false);
    const transcribed = await waitFor(client, voiceSessionId, stageSucceeded('transcription'));

    const unrenamed = transcribed.transcript!.segments.find((segment) => segment.speaker === 'spk_0');
    expect(unrenamed?.speakerId).toBeTruthy();
    const rename = await client.patch(`/api/sessions/${voiceSessionId}/speakers/${unrenamed!.speakerId}`, {
      displayName: 'Dana',
      expectedRevision: transcribed.transcript!.revision,
    });
    expect(rename.status).toBe(200);

    const generate = await client.post(`/api/sessions/${voiceSessionId}/stages/summary/generate`, {});
    expect(generate.status).toBe(202);
    const detail = await waitFor(client, voiceSessionId, (body) => body.note !== null);

    const speakers = detail.transcript!.segments.map((segment) => segment.speaker);
    expect(new Set(speakers)).toEqual(new Set(['Dana', 'Robin']));
  });
});
