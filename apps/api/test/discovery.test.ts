import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorOf } from '@voicenotes/testing';
import { voiceSessionTags } from '@voicenotes/db';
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

async function sessionWithTranscriptAndNote(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'search-meeting.wav',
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
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('search + tags (full-app seam)', () => {
  it('searches title, transcript, and note text; projection rebuild restores results', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithTranscriptAndNote(client);

    // Finishing the note renames the session to the model's title, so set a
    // distinctive one through the same endpoint a person uses.
    const renamed = await client.patch(`/api/sessions/${voiceSessionId}`, { title: 'search-meeting notes' });
    expect(renamed.status).toBe(200);

    // Transcript content searchable ('Good morning' is in the mock transcript).
    const byTranscript = (await (
      await client.get('/api/sessions?q=good%20morning')
    ).json()) as { sessions: Array<{ id: string }> };
    expect(byTranscript.sessions.map((session) => session.id)).toContain(voiceSessionId);

    // Note content searchable.
    const byNote = (await (
      await client.get('/api/sessions?q=transcript%20pipeline')
    ).json()) as { sessions: Array<{ id: string }> };
    expect(byNote.sessions.map((session) => session.id)).toContain(voiceSessionId);

    // Title searchable.
    const byTitle = (await (
      await client.get('/api/sessions?q=search-meeting')
    ).json()) as { sessions: Array<{ id: string }> };
    expect(byTitle.sessions.map((session) => session.id)).toContain(voiceSessionId);

    // Wipe the projection and rebuild: results return.
    await harness.db.execute(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`delete from voice_session_search`,
    );
    const wiped = (await (await client.get('/api/sessions?q=good%20morning')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(wiped.sessions).toHaveLength(0);

    const rebuild = await client.post('/api/settings/rebuild-search', {});
    expect(rebuild.status).toBe(200);
    expect(((await rebuild.json()) as { reindexed: number }).reindexed).toBeGreaterThanOrEqual(1);

    const restored = (await (await client.get('/api/sessions?q=good%20morning')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(restored.sessions.map((session) => session.id)).toContain(voiceSessionId);

    // Deleted text stops matching: edit segment then rebuild.
    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      transcript: { revision: number; segments: Array<{ id: string }> };
    };
    await client.patch(`/api/sessions/${voiceSessionId}/transcript`, {
      expectedRevision: detail.transcript.revision,
      segments: [{ id: detail.transcript.segments[0]!.id, text: 'Completely different words now.' }],
    });
    await client.post('/api/settings/rebuild-search', {});
    const afterEdit = (await (await client.get('/api/sessions?q=good%20morning')).json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(afterEdit.sessions.map((session) => session.id)).not.toContain(voiceSessionId);
  });

  it('manages workspace tags with uniqueness and cross-workspace refusal', async () => {
    const client = await authed();
    const created = await client.post('/api/tags', { name: '客户会议' });
    expect(created.status).toBe(201);
    const tag = (await created.json()) as { tag: { id: string } };

    // Duplicate name conflicts.
    const duplicate = await client.post('/api/tags', { name: '客户会议' });
    expect(duplicate.status).toBe(409);

    // Rename.
    const renamed = await client.patch(`/api/tags/${tag.tag.id}`, { name: '重要会议' });
    expect(renamed.status).toBe(200);

    const voiceSessionId = await sessionWithTranscriptAndNote(client);
    const assign = await client.put(`/api/sessions/${voiceSessionId}/tags`, {
      tagIds: [tag.tag.id],
    });
    expect(assign.status).toBe(200);

    // Filter by tag.
    const filtered = (await (
      await client.get(`/api/sessions?tagId=${tag.tag.id}`)
    ).json()) as { sessions: Array<{ id: string }> };
    expect(filtered.sessions.map((session) => session.id)).toContain(voiceSessionId);

    // Delete cascades the assignment.
    const removed = await client.delete(`/api/tags/${tag.tag.id}`);
    expect(removed.status).toBe(200);
    const afterDelete = (await (
      await client.get(`/api/sessions?tagId=${tag.tag.id}`)
    ).json()) as { sessions: Array<{ id: string }> };
    expect(afterDelete.sessions).toHaveLength(0);
  });

  it('refuses tags that belong to another workspace', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithTranscriptAndNote(client);

    const provisioned = await client.post('/api/ops/users', {
      email: 'foreign-owner@example.com',
      displayName: 'Foreign owner',
      password: 'another-correct-password',
    });
    expect(provisioned.status).toBe(201);
    const { workspace } = (await provisioned.json()) as { workspace: { id: string } };
    const foreign = harness.newClient();
    await foreign.primeCsrf();
    expect((await foreign.post('/api/auth/login', {
      email: 'foreign-owner@example.com',
      password: 'another-correct-password',
    })).status).toBe(200);
    const foreignTag = await foreign.post('/api/tags', { name: 'foreign' });
    expect(foreignTag.status).toBe(201);
    const { tag } = (await foreignTag.json()) as { tag: { id: string } };
    const identity = (await client.get('/api/auth/me').then((response) => response.json())) as { workspace: { id: string } };
    expect(workspace.id).not.toBe(identity.workspace.id);
    const foreignTagId = tag.id;

    const refused = await client.put(`/api/sessions/${voiceSessionId}/tags`, {
      tagIds: [foreignTagId],
    });
    expect(refused.status).toBe(400);

    const sessionTags = await harness.db
      .select()
      .from(voiceSessionTags)
      .where(and(eq(voiceSessionTags.voiceSessionId, voiceSessionId), eq(voiceSessionTags.tagId, foreignTagId)));
    expect(sessionTags).toHaveLength(0);
  });
});
