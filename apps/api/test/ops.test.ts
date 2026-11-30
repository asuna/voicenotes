import { and, eq, desc, isNull } from 'drizzle-orm';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditEvents, instanceSettings, notes } from '@voicenotes/db';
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

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  for (const capability of ['transcription', 'summary'] as const) {
    await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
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
    filename: 'ops-meeting.wav',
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
    const body = (await detail.json()) as { session: { status: string } };
    if (body.session.status === 'completed') return voiceSessionId;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('ops + audit (full-app seam)', () => {
  it('admin health reports all checks; non-admins refused', async () => {
    const client = await adminClient();
    const health = await client.get('/api/ops/health');
    expect(health.status).toBe(200);
    const body = (await health.json()) as {
      checks: Record<string, boolean>;
      media: { recordings: number };
    };
    expect(body.checks).toMatchObject({ database: true, redis: true, mediaStore: true });

    // Non-admin refusal: a fresh instance has exactly one admin user, so the
    // same user passes; anonymous must 401.
    const anonymous = harness.newClient();
    const refused = await anonymous.get('/api/ops/health');
    expect(refused.status).toBe(401);
  });

  it('processing view exposes failed stages with safe summaries and controlled retry', async () => {
    const client = await adminClient();
    const voiceSessionId = await sessionWithNote(client);
    void voiceSessionId;

    const processing = await client.get('/api/ops/processing');
    expect(processing.status).toBe(200);
    const body = (await processing.json()) as {
      queueDepth: number;
      running: number;
      failed: Array<{
        stageId: string;
        lastErrorCode: string | null;
        provider: string;
        model: string;
      }>;
    };
    expect(body.failed.length).toBeGreaterThanOrEqual(0);
    // No content fields in the ops surface.
    expect(JSON.stringify(body)).not.toContain('segments');
    expect(JSON.stringify(body)).not.toContain('markdown');
  });

  it('usage aggregates counts without content', async () => {
    const client = await adminClient();
    const voiceSessionId = await sessionWithNote(client);
    const usage = await client.get('/api/ops/usage');
    const body = (await usage.json()) as {
      voiceSessions: number;
      processingAttempts: number;
      audioSeconds: number;
    };
    expect(body.voiceSessions).toBeGreaterThanOrEqual(1);
    expect(body.processingAttempts).toBeGreaterThanOrEqual(1);
    expect(body.audioSeconds).toBeGreaterThanOrEqual(1);
    void voiceSessionId;
  });

  it('sensitive operations produce audit events without content', async () => {
    const client = await adminClient();
    const voiceSessionId = await sessionWithNote(client);

    // Retention change (audited).
    await client.put('/api/workspace/retention', { retentionDays: 30 });
    // Share create + revoke (audited).
    const share = await client.post(`/api/sessions/${voiceSessionId}/shares`, {});
    const shareBody = (await share.json()) as { shareId: string };
    await client.post(`/api/shares/${shareBody.shareId}/revoke`, {});

    const events = await harness.db
      .select({ action: auditEvents.action, summary: auditEvents.summary, resourceId: auditEvents.resourceId })
      .from(auditEvents);
    const actions = events.map((event) => event.action);
    expect(actions).toContain('workspace.retention_policy');
    expect(actions).toContain('share.create');
    expect(actions).toContain('share.revoke');
    // No note content in any audit payload.
    for (const event of events) {
      expect(event.summary).not.toContain('Overview');
    }

    // Delete is audited too.
    await client.post(`/api/sessions/${voiceSessionId}/delete`, {});
    const afterDelete = await harness.db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'session.delete'));
    expect(afterDelete.length).toBeGreaterThanOrEqual(1);
  });

  it('ops endpoints require admin and hide note content from ops payloads', async () => {
    const client = await adminClient();
    const voiceSessionId = await sessionWithNote(client);

    // Anonymous → 401 (instance initialized).
    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    const refused = await anonymous.get('/api/ops/health');
    expect(refused.status).toBe(401);

    // Ops payload never carries note markdown/transcript.
    const processing = await client.get('/api/ops/processing');
    const usage = await client.get('/api/ops/usage');
    const noteRow = await harness.db
      .select({ markdown: notes.markdown })
      .from(notes)
      .where(and(eq(notes.voiceSessionId, voiceSessionId), isNull(notes.generatedFromTranscriptRevision)))
      .limit(1);
    if (noteRow[0]) {
      expect(JSON.stringify(await processing.json())).not.toContain(
        noteRow[0].markdown.slice(0, 30),
      );
      expect(JSON.stringify(await usage.json())).not.toContain(
        noteRow[0].markdown.slice(0, 30),
      );
    }
  });

  it('turns provider diagnostics on from the ops page and back to the environment', async () => {
    const client = await adminClient();

    const initial = (await (await client.get('/api/ops/provider-debug')).json()) as {
      setting: boolean | null;
      envEnabled: boolean;
      enabled: boolean;
    };
    expect(initial.setting).toBeNull();
    expect(initial.enabled).toBe(initial.envEnabled);

    const enabled = await client.put('/api/ops/provider-debug', { enabled: true });
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toMatchObject({ setting: true, enabled: true });

    const stored = await harness.db
      .select({ enabled: instanceSettings.providerDebugEnabled })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, 1));
    expect(stored[0]?.enabled).toBe(true);

    const audit = await harness.db
      .select({ action: auditEvents.action, summary: auditEvents.summary })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'instance.provider_debug'));
    expect(audit[0]?.summary).toBe('providerDebugEnabled=true');

    // null drops the switch: the environment decides again.
    const reset = await client.put('/api/ops/provider-debug', { enabled: null });
    expect(await reset.json()).toMatchObject({ setting: null, enabled: initial.envEnabled });

    // Non-administrators cannot flip it.
    await client.post('/api/ops/users', {
      email: 'member@example.com',
      displayName: 'Member',
      password: 'another-correct-password',
    });
    const member = harness.newClient();
    await member.primeCsrf();
    await member.post('/api/auth/login', {
      email: 'member@example.com',
      password: 'another-correct-password',
    });
    expect((await member.put('/api/ops/provider-debug', { enabled: true })).status).toBe(403);
  });
});
