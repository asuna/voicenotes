import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEvents, workspaceSettings } from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const PASSWORD = 'hotword-pass';
let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  const admin = harness.newClient();
  await admin.primeCsrf();
  const init = await admin.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
});

async function makeUser(email: string, displayName: string) {
  const admin = await adminClient();
  const created = await admin.post('/api/ops/users', { email, displayName, password: PASSWORD });
  if (created.status !== 201) throw new Error(`user provisioning failed for ${email}`);
  const body = (await created.json()) as { user: { id: string }; workspace: { id: string } };
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return { client, userId: body.user.id, personalWorkspaceId: body.workspace.id };
}

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed in setup');
  return client;
}

describe('workspace hotwords (transcription biasing)', () => {
  it('defaults to empty, saves with normalization, and reads back', async () => {
    const owner = await makeUser('hotword-owner@example.com', 'Hotword Owner');

    const initial = await owner.client.get('/api/workspace/hotwords');
    expect(initial.status).toBe(200);
    expect(((await initial.json()) as { hotwords: string }).hotwords).toBe('');

    const saved = await owner.client.put('/api/workspace/hotwords', {
      hotwords: 'VoiceNotes\n\n   张伟  \n\n\n间位麻醉',
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { hotwords: string }).hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    const readBack = await owner.client.get('/api/workspace/hotwords');
    expect(((await readBack.json()) as { hotwords: string }).hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    const rows = await harness.db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, owner.personalWorkspaceId));
    expect(rows[0]?.hotwords).toBe('VoiceNotes\n张伟\n间位麻醉');

    // Every accepted save is audited.
    const audits = await harness.db
      .select({ summary: auditEvents.summary })
      .from(auditEvents)
      .where(and(eq(auditEvents.workspaceId, owner.personalWorkspaceId), eq(auditEvents.action, 'workspace.hotwords')));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.summary).toBe('3 terms');
  });

  it('caps the list at 200 terms and rejects oversized payloads', async () => {
    const owner = await makeUser('hotword-cap@example.com', 'Cap');

    const capped = await owner.client.put('/api/workspace/hotwords', {
      hotwords: Array.from({ length: 250 }, (_, i) => `term-${i}`).join('\n'),
    });
    expect(capped.status).toBe(200);
    const normalized = ((await capped.json()) as { hotwords: string }).hotwords;
    expect(normalized.split('\n')).toHaveLength(200);
    expect(normalized.startsWith('term-0')).toBe(true);

    const oversized = await owner.client.put('/api/workspace/hotwords', {
      hotwords: 'x'.repeat(4001),
    });
    expect(oversized.status).toBe(400);
    expect((await errorOf(oversized)).code).toBe('validation_error');
  });

  it('biases transcription with the session workspace list only', async () => {
    const owner = await makeUser('hotword-scope@example.com', 'Scope');
    // Instance provider config is a system-admin action.
    const admin = await adminClient();
    const save = await admin.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/echoprompt/openai/v1`,
      credential: 'good-key',
    });
    expect(save.status).toBe(200);

    await owner.client.put('/api/workspace/hotwords', { hotwords: 'PersonalTerm' });
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Scope Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const teamHeaders = { 'x-workspace-id': teamId };
    await owner.client.put('/api/workspace/hotwords', { hotwords: 'TeamTerm' }, teamHeaders);

    const personalText = (
      await transcribeWith(owner.client, 'personal-recording.wav', {})
    ).text;
    const teamText = (await transcribeWith(owner.client, 'team-recording.wav', teamHeaders)).text;

    expect(personalText).toContain('Prompt: PersonalTerm');
    expect(personalText).not.toContain('TeamTerm');
    expect(teamText).toContain('Prompt: TeamTerm');
    expect(teamText).not.toContain('PersonalTerm');
  });

  it('applies hotwords added after the first transcription when the session is retranscribed', async () => {
    const owner = await makeUser('hotword-retx@example.com', 'Retx');
    const admin = await adminClient();
    await admin.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/echoprompt/openai/v1`,
      credential: 'good-key',
    });

    await owner.client.put('/api/workspace/hotwords', { hotwords: 'FirstTerm' });
    const { voiceSessionId, firstText } = await transcribeWithPrompt(
      owner.client,
      'retx-recording.wav',
      {},
    );
    expect(firstText).toContain('Prompt: FirstTerm');

    // The workspace list changes after the transcript already exists.
    await owner.client.put('/api/workspace/hotwords', { hotwords: 'SecondTerm' });
    const retranscribed = await owner.client.post(
      `/api/sessions/${voiceSessionId}/transcription/retranscribe`,
      { transcriptLanguage: 'auto', speakerMode: 'auto', expectedSpeakers: null },
    );
    expect(retranscribed.status).toBe(200);

    const revised = await waitForTranscript(owner.client, voiceSessionId, (text) =>
      text.includes('SecondTerm'),
    );
    expect(revised).toContain('Prompt: SecondTerm');
    expect(revised).not.toContain('FirstTerm');
  });

  it('hands the current workspace terms to note regeneration', async () => {
    const owner = await makeUser('hotword-notes@example.com', 'Note Terms');
    const admin = await adminClient();
    for (const [capability, baseUrl] of [
      ['transcription', `${harness.mockProviders.baseUrl}/openai/v1`],
      ['summary', `${harness.mockProviders.baseUrl}/echoterms/openai/v1`],
    ] as const) {
      const saved = await admin.put('/api/settings/provider-configs', {
        scope: 'instance',
        capability,
        provider: 'openai',
        model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
        baseUrl,
        credential: 'good-key',
      });
      expect(saved.status).toBe(200);
    }

    await owner.client.put('/api/workspace/hotwords', { hotwords: 'AlphaTerm\n张伟' });
    const { voiceSessionId } = await transcribeWith(owner.client, 'note-terms.wav', {});
    const autoNote = await waitForNote(owner.client, voiceSessionId);
    expect(autoNote).toContain('AlphaTerm');
    expect(autoNote).toContain('张伟');

    // Terms added after the first note still reach the regenerated one.
    await owner.client.put('/api/workspace/hotwords', { hotwords: 'BetaTerm' });
    const started = await owner.client.post(`/api/sessions/${voiceSessionId}/note-preview`, {});
    expect(started.status).toBe(202);
    const candidate = await waitForPreview(owner.client, voiceSessionId);
    expect(candidate).toContain('BetaTerm');
    expect(candidate).not.toContain('AlphaTerm');
  });

  it('uses the workspace terms with the summary LLM to correct transcription errors', async () => {
    const owner = await makeUser('hotword-correct@example.com', 'Correct');
    const admin = await adminClient();
    for (const [capability, baseUrl] of [
      ['transcription', `${harness.mockProviders.baseUrl}/openai/v1`],
      ['summary', `${harness.mockProviders.baseUrl}/correctterms/openai/v1`],
    ] as const) {
      const saved = await admin.put('/api/settings/provider-configs', {
        scope: 'instance',
        capability,
        provider: 'openai',
        model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
        baseUrl,
        credential: 'good-key',
      });
      expect(saved.status).toBe(200);
    }
    await owner.client.put('/api/workspace/hotwords', { hotwords: 'AlphaTerm\n张伟' });

    const { text } = await transcribeWith(owner.client, 'correct-terms.wav', {}, { autoNote: false });
    expect(text).toContain('AlphaTerm');
    expect(text).toContain('张伟');
  });

  it('is readable by members but writable only by admins/owners', async () => {
    const owner = await makeUser('hot-team-owner@example.com', 'Team Owner');
    const member = await makeUser('hot-team-member@example.com', 'Team Member');
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Hotword Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const added = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'hot-team-member@example.com',
    });
    expect(added.status).toBe(201);

    const teamHeaders = { 'x-workspace-id': teamId };
    const saved = await owner.client.put(
      '/api/workspace/hotwords',
      { hotwords: 'DeepSeek' },
      teamHeaders,
    );
    expect(saved.status).toBe(200);

    // Member reads the team list…
    const read = await member.client.get('/api/workspace/hotwords', teamHeaders);
    expect(read.status).toBe(200);
    expect(((await read.json()) as { hotwords: string }).hotwords).toBe('DeepSeek');

    // …but cannot write it.
    const forbidden = await member.client.put(
      '/api/workspace/hotwords',
      { hotwords: 'nope' },
      teamHeaders,
    );
    expect(forbidden.status).toBe(403);
    expect((await errorOf(forbidden)).code).toBe('forbidden');
  });
});

/** Waits for the auto-generated note and returns its markdown. */
async function waitForNote(
  client: ReturnType<ApiHarness['newClient']>,
  voiceSessionId: string,
): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const response = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await response.json()) as { note: { markdown: string } | null };
    if (body.note) return body.note.markdown;
    if (Date.now() > deadline) throw new Error('note generation stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Waits for the regenerated note preview and returns its candidate markdown. */
async function waitForPreview(
  client: ReturnType<ApiHarness['newClient']>,
  voiceSessionId: string,
): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const response = await client.get(`/api/sessions/${voiceSessionId}/note-preview/latest`);
    const body = (await response.json()) as {
      preview: { status: string; candidateMarkdown: string | null } | null;
    };
    if (body.preview?.status === 'ready' && body.preview.candidateMarkdown) {
      return body.preview.candidateMarkdown;
    }
    if (Date.now() > deadline) throw new Error(`note preview stalled: ${body.preview?.status}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Polls until the transcript text satisfies `done` (retranscription rewrites it). */
async function waitForTranscript(
  client: ReturnType<ApiHarness['newClient']>,
  voiceSessionId: string,
  done: (text: string) => boolean,
  headers: Record<string, string> = {},
): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const response = await client.get(`/api/sessions/${voiceSessionId}`, headers);
    const body = (await response.json()) as {
      transcript: { segments: Array<{ text: string }> } | null;
    };
    const text = body.transcript?.segments.map((segment) => segment.text).join('\n') ?? '';
    if (text !== '' && done(text)) return text;
    if (Date.now() > deadline) throw new Error(`transcript did not settle: ${text}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Uploads a 1s silent WAV, waits for the transcript, and returns its id and text. */
async function transcribeWithPrompt(
  client: ReturnType<ApiHarness['newClient']>,
  filename: string,
  headers: Record<string, string>,
): Promise<{ voiceSessionId: string; firstText: string }> {
  const { voiceSessionId, text } = await transcribeWith(client, filename, headers);
  return { voiceSessionId, firstText: text };
}

/** Uploads a 1s silent WAV through the API and returns the session id + transcript text. */
async function transcribeWith(
  client: ReturnType<ApiHarness['newClient']>,
  filename: string,
  headers: Record<string, string>,
  options: Record<string, unknown> = {},
): Promise<{ voiceSessionId: string; text: string }> {
  const { execFile } = await import('node:child_process');
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { promisify } = await import('node:util');
  const dir = await mkdtemp(join(tmpdir(), 'vn-hotword-'));
  const path = join(dir, 'fixture.wav');
  await promisify(execFile)(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });

  const created = await client.post(
    '/api/uploads/sessions',
    { filename, sizeBytes: buffer.length, options },
    headers,
  );
  const { id } = (await created.json()) as { id: string };
  await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
      ...headers,
    },
    body: new Uint8Array(buffer),
  });
  const completed = await client.post(`/api/uploads/sessions/${id}/complete`, {}, headers);
  const { voiceSessionId } = (await completed.json()) as { voiceSessionId: string };

  const deadline = Date.now() + 30_000;
  for (;;) {
    const response = await client.get(`/api/sessions/${voiceSessionId}`, headers);
    const body = (await response.json()) as {
      transcript: { segments: Array<{ text: string }> } | null;
    };
    if (body.transcript) {
      return {
        voiceSessionId,
        text: body.transcript.segments.map((segment) => segment.text).join('\n'),
      };
    }
    if (Date.now() > deadline) throw new Error('transcription stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
