import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { artifactVersions } from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';
import { captureVersion, MAX_VERSIONS_PER_ARTIFACT } from '../src/modules/versions/version.service.js';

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

type Client = ReturnType<ApiHarness['newClient']>;

interface Detail {
  session: { id: string; status: string };
  stages: Array<{ stage: string; status: string }>;
  transcript: {
    id: string;
    revision: number;
    segments: Array<{ id: string; text: string; speaker: string | null }>;
  } | null;
  note: { title: string; blocks: Array<{ type: string; text?: string }>; version: number } | null;
  mindmap: { root: { label: string; children?: unknown[] }; revision: number } | null;
}

interface VersionList {
  kind: string;
  versions: Array<{ id: string; revision: number; source: string; createdAt: string }>;
}

async function authed(): Promise<Client> {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error(`init failed: ${init.status}`);
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/${capability === 'summary' ? 'summary' : 'transcription'}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed: ${save.status}`);
  }
  return client;
}

/** One real upload → transcript → note + mind map, so every artifact exists. */
async function completeSession(client: Client): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-versions-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post('/api/uploads/sessions', {
    filename: 'versions-meeting.wav',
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
  expect(complete.status).toBe(201);
  const voiceSessionId = ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;

  const deadline = Date.now() + 45_000;
  for (;;) {
    const detail = await sessionDetail(client, voiceSessionId);
    if (detail.note && detail.mindmap) return voiceSessionId;
    if (Date.now() > deadline) throw new Error(`session did not finish: ${JSON.stringify(detail.stages)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function sessionDetail(client: Client, sessionId: string): Promise<Detail> {
  const response = await client.get(`/api/sessions/${sessionId}`);
  expect(response.status).toBe(200);
  return (await response.json()) as Detail;
}

async function listVersions(client: Client, sessionId: string, kind: string): Promise<VersionList> {
  const response = await client.get(`/api/sessions/${sessionId}/versions?kind=${kind}`);
  expect(response.status).toBe(200);
  return (await response.json()) as VersionList;
}

describe('artifact version history', () => {
  it('snapshots transcription, generation and edits, then restores the old transcript', async () => {
    const client = await authed();
    const sessionId = await completeSession(client);
    const before = await sessionDetail(client, sessionId);

    const transcriptVersions = await listVersions(client, sessionId, 'transcript');
    expect(transcriptVersions.versions).toHaveLength(1);
    expect(transcriptVersions.versions[0]).toMatchObject({ revision: 1, source: 'transcribed' });
    expect((await listVersions(client, sessionId, 'note')).versions[0]).toMatchObject({ source: 'generated' });
    expect((await listVersions(client, sessionId, 'mindmap')).versions[0]).toMatchObject({ source: 'generated' });

    const originalText = before.transcript!.segments[0]!.text;

    // Edit one segment: the write appends an `edited` snapshot.
    const edit = await client.patch(`/api/sessions/${sessionId}/transcript`, {
      expectedRevision: before.transcript!.revision,
      segments: [{ id: before.transcript!.segments[0]!.id, text: 'Hand-corrected line' }],
    });
    expect(edit.status).toBe(200);
    const afterEdit = await listVersions(client, sessionId, 'transcript');
    expect(afterEdit.versions).toHaveLength(2);
    expect(afterEdit.versions[0]).toMatchObject({ revision: 2, source: 'edited' });

    // The older snapshot still carries the original wording.
    const oldVersionId = afterEdit.versions[1]!.id;
    const oldVersion = await client.get(`/api/sessions/${sessionId}/versions/${oldVersionId}`);
    expect(oldVersion.status).toBe(200);
    const oldPayload = (await oldVersion.json()) as {
      kind: string;
      payload: { segments: Array<{ text: string; speakerName: string | null }> };
      summary: { revision: number };
    };
    expect(oldPayload.kind).toBe('transcript');
    expect(oldPayload.summary.revision).toBe(1);
    expect(oldPayload.payload.segments[0]!.text).toBe(originalText);

    // Restoring writes it back and records the restore as its own version.
    const restored = await client.post(`/api/sessions/${sessionId}/versions/${oldVersionId}/restore`, {});
    expect(restored.status).toBe(200);
    expect(await restored.json()).toEqual({ kind: 'transcript', revision: 3 });

    const afterRestore = await sessionDetail(client, sessionId);
    expect(afterRestore.transcript!.revision).toBe(3);
    expect(afterRestore.transcript!.segments[0]!.text).toBe(originalText);

    const afterRestoreVersions = await listVersions(client, sessionId, 'transcript');
    expect(afterRestoreVersions.versions.map((version) => version.source)).toEqual([
      'restored',
      'edited',
      'transcribed',
    ]);
  });

  it('restores a note by writing it back and bumping its version', async () => {
    const client = await authed();
    const sessionId = await completeSession(client);
    const before = await sessionDetail(client, sessionId);
    const originalTitle = before.note!.title;

    const edit = await client.patch(`/api/sessions/${sessionId}/note`, {
      expectedVersion: before.note!.version,
      title: 'Hand-written title',
    });
    expect(edit.status).toBe(200);

    const versions = await listVersions(client, sessionId, 'note');
    expect(versions.versions.map((version) => version.source)).toEqual(['edited', 'generated']);

    const restore = await client.post(`/api/sessions/${sessionId}/versions/${versions.versions[1]!.id}/restore`, {});
    expect(restore.status).toBe(200);
    const restoredNote = await sessionDetail(client, sessionId);
    expect(restoredNote.note!.title).toBe(originalTitle);
    expect(restoredNote.note!.version).toBe(before.note!.version + 2);
    expect((await listVersions(client, sessionId, 'note')).versions[0]!.source).toBe('restored');
  });

  it('restores a mind map and refuses unknown or unowned versions', async () => {
    const client = await authed();
    const sessionId = await completeSession(client);
    const before = await sessionDetail(client, sessionId);
    const versions = await listVersions(client, sessionId, 'mindmap');
    expect(versions.versions).toHaveLength(1);

    const payload = (await (
      await client.get(`/api/sessions/${sessionId}/versions/${versions.versions[0]!.id}`)
    ).json()) as { kind: string; payload: { root: { label: string } } };
    expect(payload.kind).toBe('mindmap');
    expect(payload.payload.root.label).toBe(before.mindmap!.root.label);

    const restore = await client.post(`/api/sessions/${sessionId}/versions/${versions.versions[0]!.id}/restore`, {});
    expect(restore.status).toBe(200);
    const after = await sessionDetail(client, sessionId);
    expect(after.mindmap!.revision).toBe(before.mindmap!.revision + 1);

    // Unknown ids and a missing/unknown kind are client errors, not 500s.
    const unknown = await client.get(`/api/sessions/${sessionId}/versions/00000000-0000-4000-8000-000000000000`);
    expect(unknown.status).toBe(404);
    const noKind = await client.get(`/api/sessions/${sessionId}/versions`);
    expect(noKind.status).toBe(400);
    expect((await errorOf(noKind)).code).toBe('validation_error');
  });

  it('hides another workspace’s history', async () => {
    const client = await authed();
    const sessionId = await completeSession(client);

    // A second account gets its own Personal Workspace and cannot see the first.
    await client.put('/api/ops/registration', { enabled: true });
    const stranger = harness.newClient();
    await stranger.primeCsrf();
    const registered = await stranger.post('/api/auth/register', {
      email: 'stranger@example.com',
      displayName: 'Stranger',
      password: 'correct-horse-battery',
    });
    expect(registered.status).toBe(201);

    const versions = await listVersions(client, sessionId, 'note');
    const foreignList = await stranger.get(`/api/sessions/${sessionId}/versions?kind=note`);
    expect(foreignList.status).toBe(404);
    const foreignGet = await stranger.get(`/api/sessions/${sessionId}/versions/${versions.versions[0]!.id}`);
    expect(foreignGet.status).toBe(404);
    const foreignRestore = await stranger.post(
      `/api/sessions/${sessionId}/versions/${versions.versions[0]!.id}/restore`,
      {},
    );
    expect(foreignRestore.status).toBe(404);
  });

  it('keeps only the newest snapshots per artifact', async () => {
    const client = await authed();
    const sessionId = await completeSession(client);
    const workspaceId = harness.workspaceId ? await harness.workspaceId() : '';
    expect(workspaceId).not.toBe('');

    const extra = MAX_VERSIONS_PER_ARTIFACT + 5;
    for (let index = 0; index < extra; index += 1) {
      await captureVersion(harness.db, {
        workspaceId,
        voiceSessionId: sessionId,
        kind: 'note',
        source: 'edited',
      });
    }

    const rows = await harness.db
      .select({ revision: artifactVersions.revision })
      .from(artifactVersions)
      .where(and(eq(artifactVersions.voiceSessionId, sessionId), eq(artifactVersions.kind, 'note')))
      .orderBy(sql`revision desc`);
    expect(rows).toHaveLength(MAX_VERSIONS_PER_ARTIFACT);
    expect(rows[0]!.revision).toBe(1 + extra);
    expect(rows.at(-1)!.revision).toBe(1 + extra - (MAX_VERSIONS_PER_ARTIFACT - 1));

    const listed = await listVersions(client, sessionId, 'note');
    expect(listed.versions).toHaveLength(MAX_VERSIONS_PER_ARTIFACT);
  });
});
