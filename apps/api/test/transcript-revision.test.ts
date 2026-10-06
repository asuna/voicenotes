import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notes, transcriptSegments, transcripts } from '@voicenotes/db';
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

async function authedWithProviders() {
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

async function sessionWithTranscript(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'revise-meeting.wav',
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

  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as {
      session: { status: string };
      transcript: { revision: number; segments: Array<{ id: string }> } | null;
    };
    if (body.session.status === 'completed') return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function detail(client: ReturnType<typeof harness.newClient>, voiceSessionId: string) {
  const detail = await client.get(`/api/sessions/${voiceSessionId}`);
  return (await detail.json()) as {
    staleNote: boolean;
    note: { generatedFromTranscriptRevision: number; title: string } | null;
    transcript: {
      revision: number;
      segments: Array<{ id: string; text: string; speaker: string | null; speakerId: string | null }>;
    } | null;
  };
}

describe('transcript revision + stale note detection (full-app seam)', () => {
  it('edits a segment with CAS; stale revision conflicts without overwriting', async () => {
    const client = await authedWithProviders();
    const voiceSessionId = await sessionWithTranscript(client);
    const before = await detail(client, voiceSessionId);
    const segment = before.transcript!.segments[0]!;
    const originalText = segment.text;

    // Stale revision → conflict, no change.
    const stale = await client.patch(`/api/sessions/${voiceSessionId}/transcript`, {
      expectedRevision: 99,
      segments: [{ id: segment.id, text: 'should not apply' }],
    });
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).details).toMatchObject({ currentRevision: before.transcript!.revision });

    const afterStale = await detail(client, voiceSessionId);
    expect(afterStale.transcript!.segments[0]!.text).toBe(originalText);
    expect(afterStale.transcript!.revision).toBe(before.transcript!.revision);

    // Correct revision → edit lands and bumps revision.
    const save = await client.patch(`/api/sessions/${voiceSessionId}/transcript`, {
      expectedRevision: before.transcript!.revision,
      segments: [{ id: segment.id, text: 'Corrected proper noun: Kvetchly.' }],
    });
    expect(save.status).toBe(200);
    const afterEdit = await detail(client, voiceSessionId);
    expect(afterEdit.transcript!.revision).toBe(before.transcript!.revision + 1);
    expect(afterEdit.transcript!.segments[0]!.text).toContain('Kvetchly');
  });

  it('renames a speaker once and applies the name to every segment', async () => {
    const client = await authedWithProviders();
    const voiceSessionId = await sessionWithTranscript(client);
    const before = await detail(client, voiceSessionId);
    const speakers = [...new Set(before.transcript!.segments.map((segment) => segment.speakerId))];
    expect(speakers.length).toBeGreaterThanOrEqual(1);
    const target = speakers[0]!;

    const rename = await client.patch(`/api/sessions/${voiceSessionId}/speakers/${target}`, {
      expectedRevision: before.transcript!.revision,
      displayName: '张伟',
    });
    expect(rename.status).toBe(200);

    const after = await detail(client, voiceSessionId);
    expect(after.transcript!.revision).toBe(before.transcript!.revision + 1);
    for (const segment of after.transcript!.segments) {
      if (segment.speakerId === target) {
        expect(segment.speaker).toBe('张伟');
      }
    }
  });

  it('merges adjacent segments; non-adjacent merges are refused', async () => {
    const client = await authedWithProviders();
    const voiceSessionId = await sessionWithTranscript(client);
    const before = await detail(client, voiceSessionId);
    expect(before.transcript!.segments.length).toBeGreaterThanOrEqual(2);
    const [first, second] = before.transcript!.segments;

    // A third, later segment makes non-adjacency testable.
    const thirdId = '33333333-3333-7333-8333-333333333333';
    await harness.db.insert(transcriptSegments).values({
      id: thirdId,
      transcriptId: (
        await harness.db
          .select({ id: transcripts.id })
          .from(transcripts)
          .where(eq(transcripts.voiceSessionId, voiceSessionId))
          .limit(1)
      )[0]!.id,
      seq: 2,
      startMs: 4500,
      endMs: 5000,
      text: 'Later segment.',
    });

    // Merging first+third (skipping second) is refused: not adjacent.
    const bad = await client.post(`/api/sessions/${voiceSessionId}/transcript/merge`, {
      expectedRevision: before.transcript!.revision,
      segmentIds: [first!.id, thirdId],
    });
    expect(bad.status).toBe(400);
    // The refused merge must not change anything.
    const afterBad = await detail(client, voiceSessionId);
    expect(afterBad.transcript!.revision).toBe(before.transcript!.revision);
    expect(afterBad.transcript!.segments).toHaveLength(before.transcript!.segments.length + 1);

    const merge = await client.post(`/api/sessions/${voiceSessionId}/transcript/merge`, {
      expectedRevision: before.transcript!.revision,
      segmentIds: [first!.id, second!.id],
    });
    expect(merge.status).toBe(200);
    const merged = (await merge.json()) as { revision: number; text: string };

    const after = await detail(client, voiceSessionId);
    expect(after.transcript!.revision).toBe(merged.revision);
    expect(after.transcript!.segments).toHaveLength(before.transcript!.segments.length); // +3rd −merged = before
    const mergedRow = after.transcript!.segments.find((segment) => segment.id === first!.id)!;
    expect(mergedRow.text).toBe(merged.text);
    expect(mergedRow.startMs).toBeLessThanOrEqual(mergedRow.endMs);
  });

  it('marks the note stale after transcript edits without touching its content', async () => {
    const client = await authedWithProviders();
    const voiceSessionId = await sessionWithTranscript(client);

    // Note generated from revision 1 (auto-note).
    const before = await detail(client, voiceSessionId);
    expect(before.staleNote).toBe(false);
    expect(before.note).not.toBeNull();
    const noteTitleBefore = before.note!.title;

    // Edit a segment.
    const segment = before.transcript!.segments[0]!;
    await client.patch(`/api/sessions/${voiceSessionId}/transcript`, {
      expectedRevision: before.transcript!.revision,
      segments: [{ id: segment.id, text: 'Edited after the note was generated.' }],
    });

    const after = await detail(client, voiceSessionId);
    expect(after.staleNote).toBe(true);
    // Note content unchanged; regeneration is a separate, explicit action.
    expect(after.note!.title).toBe(noteTitleBefore);
    const noteRows = await harness.db
      .select({ revision: notes.generatedFromTranscriptRevision })
      .from(notes)
      .where(and(eq(notes.voiceSessionId, voiceSessionId)));
    expect(noteRows[0]!.revision).toBe(1);

    const transcriptsRows = await harness.db
      .select({ revision: transcripts.revision })
      .from(transcripts)
      .where(eq(transcripts.voiceSessionId, voiceSessionId));
    expect(transcriptsRows[0]!.revision).toBe(2);
  });

  it('keeps segment seek targets valid after edits and merges', async () => {
    const client = await authedWithProviders();
    const voiceSessionId = await sessionWithTranscript(client);
    const before = await detail(client, voiceSessionId);
    const [first, second] = before.transcript!.segments;

    await client.post(`/api/sessions/${voiceSessionId}/transcript/merge`, {
      expectedRevision: before.transcript!.revision,
      segmentIds: [first!.id, second!.id],
    });

    const after = await detail(client, voiceSessionId);
    const mergedSegment = after.transcript!.segments.find((segment) => segment.id === first!.id)!;
    // The merged segment keeps its start time, so clicking it still seeks right.
    expect(mergedSegment.startMs).toBe(first!.startMs);
    expect(mergedSegment.endMs).toBeGreaterThanOrEqual(second!.endMs);
    // No leftover segments rows for the removed segment.
    const segmentsRows = await harness.db
      .select({ id: transcriptSegments.id })
      .from(transcriptSegments)
      .where(eq(transcriptSegments.id, second!.id));
    expect(segmentsRows).toHaveLength(0);
  });
});
