import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notePreviews, notes, processingStages, voiceSessions } from '@voicenotes/db';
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

async function authedWithNote(autoNote = true) {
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
  void autoNote;
  return client;
}

async function sessionWithNote(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'preview-meeting.wav',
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
    if (Date.now() > deadline) throw new Error(`pipeline stalled: ${body.session.status}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function waitForPreviewReady(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  timeoutMs = 30_000,
): Promise<{
  id: string;
  status: string;
  candidateTitle: string | null;
  sourceTranscriptRevision: number | null;
  suggestedSessionTitle: string | null;
}> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const latest = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
    const body = (await latest.json()) as {
      preview: {
        id: string;
        status: string;
        candidateTitle: string | null;
        sourceTranscriptRevision: number | null;
        suggestedSessionTitle: string | null;
      } | null;
    };
    if (body.preview && (body.preview.status === 'ready' || body.preview.status === 'expired')) {
      return body.preview;
    }
    if (Date.now() > deadline) throw new Error(`preview stalled: ${JSON.stringify(body.preview)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('note preview regeneration (full-app seam)', () => {
  it('creates one candidate, rejects keep the note, accept replaces atomically', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);
    const before = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      note: { version: number; title: string };
    };
    expect(before.note!.title).toBe('Meeting Notes');

    // Start regeneration.
    const start = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(start.status).toBe(202);

    // Duplicate request while generating → single candidate.
    const duplicate = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(duplicate.status).toBe(409);
    expect((await errorOf(duplicate)).details).toMatchObject({ reason: 'preview_active' });

    const preview = await waitForPreviewReady(client, voiceSessionId);
    expect(preview.status).toBe('ready');
    expect(preview.candidateTitle).toBe('Meeting Notes');
    expect(preview.sourceTranscriptRevision).toBe(1);

    // Reject → note unchanged.
    const reject = await client.post(`/api/sessions/${voiceSessionId}/note-preview/${preview.id}/reject`, {});
    expect(reject.status).toBe(200);
    const afterReject = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      note: { title: string; version: number };
    };
    expect(afterReject.note!.title).toBe('Meeting Notes');
    expect(afterReject.note!.version).toBe(before.note!.version);

    // Regenerate again and accept this time.
    const start2 = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(start2.status).toBe(202);
    const preview2 = await waitForPreviewReady(client, voiceSessionId);
    const accept = await client.post(`/api/sessions/${voiceSessionId}/note-preview/${preview2.id}/accept`, {});
    expect(accept.status).toBe(200);
    const acceptBody = (await accept.json()) as { accepted: boolean; note: { version: number } };
    expect(acceptBody.accepted).toBe(true);
    expect(acceptBody.note.version).toBe(before.note!.version + 1);

    // Preview is closed; a third generate is possible and the old candidate is inert.
    const rows = await harness.db
      .select({ status: notePreviews.status })
      .from(notePreviews)
      .where(eq(notePreviews.voiceSessionId, voiceSessionId));
    expect(rows.filter((row) => row.status === 'ready')).toHaveLength(0);
  });

  it('protects a manually edited session title from the model suggestion', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);

    // User edits the session title manually (title_edited_at set via note PATCH
    // is for notes; the session title edit endpoint is title update — simulate
    // the user renaming the session through the session API when present; MVP:
    // direct DB edit mirrors a user edit).
    await harness.db
      .update(voiceSessions)
      .set({ title: 'My Own Title', titleEditedAt: new Date() })
      .where(eq(voiceSessions.id, voiceSessionId));

    await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    const preview = await waitForPreviewReady(client, voiceSessionId);
    expect(preview.suggestedSessionTitle).toBe('Meeting Notes'); // model still suggests

    const accept = await client.post(`/api/sessions/${voiceSessionId}/note-preview/${preview.id}/accept`, {});
    expect(accept.status).toBe(200);

    const session = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      session: { title: string };
    };
    expect(session.session.title).toBe('My Own Title'); // NOT overwritten
  });

  it('stale candidates (transcript changed after generation) need explicit confirmation', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);

    await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    const preview = await waitForPreviewReady(client, voiceSessionId);

    // Transcript edit after generation → candidate stale.
    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      transcript: { revision: number; segments: Array<{ id: string }> };
    };
    await client.patch(`/api/sessions/${voiceSessionId}/transcript`, {
      expectedRevision: detail.transcript.revision,
      segments: [{ id: detail.transcript.segments[0]!.id, text: 'Edited during preview review.' }],
    });

    // Accept without confirmation → refused with stale_preview.
    const refused = await client.post(
      `/api/sessions/${voiceSessionId}/note-preview/${preview.id}/accept`,
      {},
    );
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).details).toMatchObject({
      reason: 'stale_preview',
      sourceRevision: 1,
      currentRevision: 2,
    });

    // Current note untouched by the refusal.
    const noteRows = await harness.db
      .select({ revision: notes.generatedFromTranscriptRevision })
      .from(notes)
      .where(and(eq(notes.voiceSessionId, voiceSessionId)));
    expect(noteRows[0]!.revision).toBe(1);

    // Explicit confirmation accepts anyway.
    const confirmed = await client.post(
      `/api/sessions/${voiceSessionId}/note-preview/${preview.id}/accept`,
      { confirmStale: true },
    );
    expect(confirmed.status).toBe(200);
    const confirmedBody = (await confirmed.json()) as { staleAccepted: boolean };
    expect(confirmedBody.staleAccepted).toBe(true);
  });

  it('previews write candidates without disturbing the current note while generating', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);

    await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    const preview = await waitForPreviewReady(client, voiceSessionId);

    // Current note row count unchanged.
    const noteRows = await harness.db.select().from(notes).where(eq(notes.voiceSessionId, voiceSessionId));
    expect(noteRows).toHaveLength(1);

    const accept = await client.post(`/api/sessions/${voiceSessionId}/note-preview/${preview.id}/accept`, {});
    expect(accept.status).toBe(200);
    const noteRowsAfter = await harness.db.select().from(notes).where(eq(notes.voiceSessionId, voiceSessionId));
    expect(noteRowsAfter).toHaveLength(1); // replaced in place, not duplicated
  });

  /**
   * The reported symptom: the panel sits on "generating" forever and the retry
   * answers preview_active, because the request wrote the row and only success
   * ever closed it. Restarting cannot help — the row is in the database.
   */
  it('releases a preview whose stage died instead of waiting for the hourly prune', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);
    const me = (await (await client.get('/api/auth/me')).json()) as { workspace: { id: string } };

    const stageId = randomUUID();
    await harness.db.insert(processingStages).values({
      id: stageId,
      voiceSessionId,
      workspaceId: me.workspace.id,
      stage: 'summary',
      purpose: 'preview',
      status: 'failed',
      lastErrorCode: 'provider_malformed_response',
    });
    await harness.db.insert(notePreviews).values({
      id: randomUUID(),
      voiceSessionId,
      workspaceId: me.workspace.id,
      stageId,
      status: 'generating',
    });

    // Reading the status closes the row instead of echoing "generating".
    const latest = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
    const body = (await latest.json()) as { preview: { status: string } | null };
    expect(body.preview?.status).toBe('expired');

    // And the retry is not refused as an active preview.
    const retry = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(retry.status).toBe(202);
    const ready = await waitForPreviewReady(client, voiceSessionId);
    expect(ready.status).toBe('ready');
  });

  it('closes the preview when the provider fails, so the next attempt is possible', async () => {
    const client = await authedWithNote();
    const voiceSessionId = await sessionWithNote(client);

    // The summary call fails: the stage ends, and the row must follow it.
    const broken = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/ratelimited/openai/v1`,
      credential: 'good-key',
    });
    expect(broken.status).toBe(200);

    const start = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(start.status).toBe(202);
    const expired = await waitForPreviewReady(client, voiceSessionId, 20_000);
    expect(expired.status).toBe('expired');

    const retry = await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(retry.status).toBe(202);
  });
});
