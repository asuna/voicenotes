import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notes, processingAttempts, processingStages } from '@voicenotes/db';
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

async function authed(options: { autoNote?: boolean; summaryScenario?: string } = {}) {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  const scenario = options.summaryScenario ? `/${options.summaryScenario}` : '';
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}${capability === 'summary' ? scenario : ''}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}: ${save.status}`);
  }
  return client;
}

async function uploadAndTranscribe(client: ReturnType<typeof harness.newClient>, autoNote: boolean): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post('/api/uploads/sessions', {
    filename: 'notes-meeting.wav',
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
  expect(complete.status).toBe(201);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

async function waitFor(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  predicate: (detail: { session: { status: string }; note: unknown; stages: Array<{ stage: string; status: string }> }) => boolean,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as Parameters<typeof predicate>[0];
    if (predicate(body)) return;
    if (Date.now() > deadline) throw new Error(`condition not met: ${JSON.stringify(body.stages)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('notes via OpenAI summary (full-app seam)', () => {
  it('generates a note automatically when auto-note is enabled', async () => {
    const client = await authed();
    const voiceSessionId = await uploadAndTranscribe(client, true);

    await waitFor(client, voiceSessionId, (detail) => detail.note !== null);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      note: {
        title: string;
        blocks: Array<{ type: string; text: string }>;
        version: number;
        generatedFromTranscriptRevision: number;
        provider: string;
        model: string;
        markdown: string;
      };
    };
    expect(body.session.status).toBe('completed');
    expect(body.note.provider).toBe('openai');
    expect(body.note.model).toBe('gpt-4o-mini');
    expect(body.note.title).toBe('Meeting Notes');
    expect(body.note.generatedFromTranscriptRevision).toBe(1);
    expect(body.note.blocks.some((block) => block.type === 'heading')).toBe(true);
    expect(body.note.markdown).toContain('Overview');

    // One summary stage, succeeded; the note row is unique per session.
    const stages = await harness.db
      .select()
      .from(processingStages)
      .where(eq(processingStages.voiceSessionId, voiceSessionId));
    expect(stages.filter((stage) => stage.stage === 'summary')).toHaveLength(1);
    expect(stages.find((stage) => stage.stage === 'summary')!.status).toBe('succeeded');
  });

  it('supports manual generation when auto-note is off, refusing duplicates', async () => {
    const client = await authed();
    const voiceSessionId = await uploadAndTranscribe(client, false);

    // Generation needs a transcript; before it exists this would conflict, but
    // the transcript completes quickly — poll for the right window.
    await waitFor(client, voiceSessionId, (detail) => detail.stages.find((s) => s.stage === 'transcription')?.status === 'succeeded');

    const generate = await client.post(`/api/sessions/${voiceSessionId}/stages/summary/generate`, {});
    expect(generate.status).toBe(202);
    await waitFor(client, voiceSessionId, (detail) => detail.note !== null);

    // A second generate conflicts — the note exists (preview flow comes later).
    const again = await client.post(`/api/sessions/${voiceSessionId}/stages/summary/generate`, {});
    expect(again.status).toBe(409);
    expect((await errorOf(again)).details).toMatchObject({ reason: 'note_exists' });
  });

  it('keeps the transcript intact when the summary stage fails', async () => {
    const client = await authed({ summaryScenario: 'ratelimited' });
    const voiceSessionId = await uploadAndTranscribe(client, true);

    await waitFor(client, voiceSessionId, (detail) => detail.session.status === 'note_failed');

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      transcript: { segments: unknown[] } | null;
      stages: Array<{ stage: string; status: string; lastErrorCode: string | null }>;
    };
    expect(body.session.status).toBe('note_failed');
    expect(body.transcript).not.toBeNull(); // summary failure never touches the transcript
    const summary = body.stages.find((stage) => stage.stage === 'summary');
    expect(summary!.lastErrorCode).toBe('provider_rate_limited');
    const transcription = body.stages.find((stage) => stage.stage === 'transcription');
    expect(transcription!.status).toBe('succeeded');
  });


  it('retries the primary twice, then hands summary generation to the fallback provider', async () => {
    const client = await authed({ summaryScenario: 'chatfails' });
    const fallback = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      role: 'fallback',
      provider: 'openai-compatible',
      model: 'fallback-model',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(fallback.status).toBe(200);

    const voiceSessionId = await uploadAndTranscribe(client, true);
    await waitFor(client, voiceSessionId, (detail) => detail.note !== null);

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      note: { provider: string; model: string; title: string } | null;
    };
    expect(body.note).toMatchObject({
      provider: 'openai-compatible',
      model: 'fallback-model',
      title: 'Meeting Notes',
    });

    const stages = await harness.db
      .select()
      .from(processingStages)
      .where(eq(processingStages.voiceSessionId, voiceSessionId));
    const summary = stages.find((stage) => stage.stage === 'summary')!;
    expect(summary.status).toBe('succeeded');
    expect(summary.failureCount).toBe(2);
    expect(summary.providerSnapshot).toMatchObject({ provider: 'openai-compatible', role: 'fallback' });

    const attempts = await harness.db
      .select()
      .from(processingAttempts)
      .where(eq(processingAttempts.stageId, summary.id));
    const summaryAttempts = attempts.sort((a, b) => a.attemptNumber - b.attemptNumber);
    expect(summaryAttempts.map((attempt) => [attempt.provider, attempt.status])).toEqual([
      ['openai', 'failed'],
      ['openai', 'failed'],
      ['openai-compatible', 'succeeded'],
    ]);
  }, 40_000);
  it('edits the note with optimistic concurrency and stable projections', async () => {
    const client = await authed();
    const voiceSessionId = await uploadAndTranscribe(client, true);
    await waitFor(client, voiceSessionId, (detail) => detail.note !== null);

    // Stale version → stable conflict with the current version in details.
    const stale = await client.patch(`/api/sessions/${voiceSessionId}/note`, {
      title: 'Stale Edit',
      expectedVersion: 99,
    });
    expect(stale.status).toBe(409);

    // Current version → saves, bumps version, records manual title edit.
    const save = await client.patch(`/api/sessions/${voiceSessionId}/note`, {
      title: 'My Renamed Note',
      blocks: [
        { type: 'heading', text: 'Decisions' },
        { type: 'bullet', text: 'Ship the MVP.' },
      ],
      expectedVersion: 1,
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as { version: number; markdown: string };
    expect(saved.version).toBe(2);
    expect(saved.markdown).toContain('## Decisions');
    expect(saved.markdown).toContain('- Ship the MVP.');

    const rows = await harness.db
      .select()
      .from(notes)
      .where(and(eq(notes.voiceSessionId, voiceSessionId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe('My Renamed Note');
    expect(rows[0]!.version).toBe(2);
  });
});
