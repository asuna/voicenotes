import { and, eq } from 'drizzle-orm';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { actionItems } from '@voicenotes/db';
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
    filename: 'todos-meeting.wav',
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

describe('action items (full-app seam)', () => {
  it('extracts structured action items from the summary with due dates', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);

    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      actionItems: Array<{ text: string; dueDate: string; completed: boolean }>;
    };
    expect(detail.actionItems).toHaveLength(1);
    expect(detail.actionItems[0]).toMatchObject({
      text: 'Confirm the release window',
      dueDate: '2026-11-01',
      completed: false,
    });
  });

  it('supports manual create, edit with CAS, complete/reopen, and delete', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);

    const created = await client.post(`/api/sessions/${voiceSessionId}/action-items`, {
      text: 'Manually added follow-up',
      dueDate: '2026-12-24',
      assigneeName: '李雷',
    });
    expect(created.status).toBe(201);
    const item = (await created.json()) as { item: { id: string; version: number } };

    // Concurrent edit → conflict.
    const stale = await client.patch(`/api/action-items/${item.item.id}`, {
      text: 'stale',
      expectedVersion: 99,
    });
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).details).toMatchObject({ reason: 'version_conflict' });

    // Complete with the real version.
    const complete = await client.patch(`/api/action-items/${item.item.id}`, {
      completed: true,
      expectedVersion: item.item.version,
    });
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as { item: { completed: boolean } }).item.completed).toBe(true);

    // Reopen.
    const reopen = await client.patch(`/api/action-items/${item.item.id}`, {
      completed: false,
      expectedVersion: item.item.version + 1,
    });
    expect(((await reopen.json()) as { item: { completed: boolean } }).item.completed).toBe(false);

    // Delete.
    const deleted = await client.delete(`/api/action-items/${item.item.id}`);
    expect(deleted.status).toBe(200);
    expect(((await deleted.json()) as { deleted: boolean }).deleted).toBe(true);
  });

  it('filters the todos view by completion status and due date', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);

    // The extracted item is due 2026-11-01; add one further out and complete it.
    const created = await client.post(`/api/sessions/${voiceSessionId}/action-items`, {
      text: 'Later follow-up',
      dueDate: '2027-06-01',
    });
    const item2 = (await created.json()) as { item: { id: string; version: number } };
    await client.patch(`/api/action-items/${item2.item.id}`, {
      completed: true,
      expectedVersion: item2.item.version,
    });

    const openOnly = (await (
      await client.get('/api/action-items?completed=false')
    ).json()) as { items: Array<{ text: string }> };
    expect(openOnly.items.map((item) => item.text)).toContain('Confirm the release window');
    expect(openOnly.items.map((item) => item.text)).not.toContain('Later follow-up');

    const doneOnly = (await (
      await client.get('/api/action-items?completed=true')
    ).json()) as { items: Array<{ text: string }> };
    expect(doneOnly.items.map((item) => item.text)).toEqual(['Later follow-up']);

    const dueFiltered = (await (
      await client.get('/api/action-items?completed=false&dueBefore=2026-12-01')
    ).json()) as { items: Array<{ text: string }> };
    expect(dueFiltered.items.map((item) => item.text)).toEqual(['Confirm the release window']);
  });

  it('accepting a preview replaces action items in one transaction, preserving completion for unchanged text', async () => {
    const client = await authed();
    const voiceSessionId = await sessionWithNote(client);

    // User completes the extracted item manually.
    const detail = (await (await client.get(`/api/sessions/${voiceSessionId}`)).json()) as {
      actionItems: Array<{ id: string; version?: number }>;
    };
    expect(detail.actionItems).toHaveLength(1);
    const version = await harness.db
      .select({ version: actionItems.version })
      .from(actionItems)
      .where(and(eq(actionItems.voiceSessionId, voiceSessionId)));
    await client.patch(`/api/action-items/${detail.actionItems[0]!.id}`, {
      completed: true,
      expectedVersion: version[0]!.version,
    });

    // Regenerate via preview and accept: items replaced, completion survives.
    await client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    const deadline = Date.now() + 30_000;
    let ready = false;
    for (;;) {
      const latest = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
      const body = (await latest.json()) as { preview: { status: string } | null };
      if (body.preview?.status === 'ready') {
        ready = true;
        break;
      }
      if (Date.now() > deadline) throw new Error('preview stalled');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(ready).toBe(true);
    const latest = (await (
      await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`)
    ).json()) as { preview: { id: string } };
    const accept = await client.post(
      `/api/sessions/${voiceSessionId}/note-preview/${latest.preview!.id}/accept`,
      {},
    );
    expect(accept.status).toBe(200);

    const items = await harness.db
      .select({ text: actionItems.text, completedAt: actionItems.completedAt })
      .from(actionItems)
      .where(eq(actionItems.voiceSessionId, voiceSessionId));
    expect(items).toHaveLength(1);
    expect(items[0]!.text).toBe('Confirm the release window');
    expect(items[0]!.completedAt).not.toBeNull(); // completion preserved through replacement
  });
});
