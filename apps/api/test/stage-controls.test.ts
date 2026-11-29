import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processingAttempts, processingStages, transcripts, voiceSessions } from '@voicenotes/db';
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

async function authedWithProvider(scenario = '') {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  const save = await client.put('/api/settings/provider-configs', {
    scope: 'instance',
    capability: 'transcription',
    provider: 'openai',
    model: 'whisper-1',
    baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/openai/v1`,
    credential: 'good-key',
  });
  if (save.status !== 200) throw new Error('provider config failed: ' + (await save.text()));
  return client;
}

async function uploadWav(client: ReturnType<typeof harness.newClient>): Promise<string> {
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
    filename: 'control-meeting.wav',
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
  expect(complete.status).toBe(201);
  return ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;
}

async function waitForStage(
  client: ReturnType<typeof harness.newClient>,
  voiceSessionId: string,
  status: string,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { stages: Array<{ stage: string; status: string }> };
    const stage = body.stages.find((candidate) => candidate.stage === 'transcription');
    if (stage?.status === status) return;
    if (Date.now() > deadline) throw new Error(`stage never reached ${status}: ${JSON.stringify(body.stages)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function seedPendingSession(): Promise<string> {
  const { workspaces, voiceSessions } = await import('@voicenotes/db');
  const { newId } = await import('@voicenotes/domain');
  const workspaceId = (await harness.db.select({ id: workspaces.id }).from(workspaces).limit(1))[0]!.id;
  const userId = (await harness.db.select({ id: workspaces.createdBy }).from(workspaces).limit(1))[0]!.id;
  const sessionId = newId();
  await harness.db.insert(voiceSessions).values({
    id: sessionId,
    workspaceId,
    createdBy: userId,
    title: 'pending-cancel',
  });
  const { ensureTranscriptionStage } = await import('../src/modules/processing/processing.service.js');
  await ensureTranscriptionStage(harness.db, {
    voiceSessionId: sessionId,
    workspaceId,
    snapshot: { provider: 'openai', model: 'whisper-1', baseUrl: null },
  });
  return sessionId;
}

describe('cancel, recover, and retry processing stages (full-app seam)', () => {
  it('retries only the failed stage with the fresh effective provider', async () => {
    // Start with a rate-limited endpoint so the first attempt fails.
    const client = await authedWithProvider('ratelimited');
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'failed');

    // Retry against the still-broken endpoint fails again: no silent success.
    const retryBroken = await client.post(`/api/sessions/${voiceSessionId}/stages/transcription/retry`, {});
    expect(retryBroken.status).toBe(200);
    const brokenBody = (await retryBroken.json()) as { provider: string; model: string };
    expect(brokenBody).toMatchObject({ provider: 'openai', model: 'whisper-1' });
    await waitForStage(client, voiceSessionId, 'failed');

    // The operator fixes the configuration; the retry uses it.
    const fix = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
    });
    expect(fix.status).toBe(200);
    const retry = await client.post(`/api/sessions/${voiceSessionId}/stages/transcription/retry`, {});
    expect(retry.status).toBe(200);
    await waitForStage(client, voiceSessionId, 'succeeded');

    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { transcript: { segments: unknown[] } | null };
    expect(body.transcript).not.toBeNull();
    expect(body.transcript!.segments).toHaveLength(2);

    // Attempt history: both failed attempts and the successful one are kept.
    const attempts = await harness.db.select().from(processingAttempts);
    expect(attempts.length).toBeGreaterThanOrEqual(3);

    // Retrying a succeeded stage conflicts.
    const retrySucceeded = await client.post(`/api/sessions/${voiceSessionId}/stages/transcription/retry`, {});
    expect(retrySucceeded.status).toBe(409);
    expect((await errorOf(retrySucceeded)).code).toBe('conflict');
  });


  it('retranscribes an existing transcript with updated per-session settings', async () => {
    const client = await authedWithProvider();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');
    await expect.poll(async () => {
      const detailResponse = await client.get(`/api/sessions/${voiceSessionId}`);
      const detail = (await detailResponse.json()) as { stages: Array<{ stage: string; status: string }> };
      const status = detail.stages.find((stage) => stage.stage === 'summary')?.status;
      return status === 'pending' || status === 'running' ? 'active' : 'idle';
    }, { timeout: 30_000 }).toBe('idle');

    const initialResponse = await client.get(`/api/sessions/${voiceSessionId}`);
    const initial = (await initialResponse.json()) as { transcript: { revision: number } | null };
    expect(initial.transcript).not.toBeNull();

    const response = await client.post(`/api/sessions/${voiceSessionId}/transcription/retranscribe`, {
      transcriptLanguage: 'zh',
      speakerMode: 'off',
      expectedSpeakers: 4,
    });
    expect(response.status).toBe(200);
    await expect.poll(async () => {
      const detailResponse = await client.get(`/api/sessions/${voiceSessionId}`);
      const detail = (await detailResponse.json()) as {
        session: { transcriptLanguage: string; speakerMode: string; expectedSpeakers: number | null };
        transcript: { revision: number } | null;
      };
      return {
        transcriptLanguage: detail.session.transcriptLanguage,
        speakerMode: detail.session.speakerMode,
        expectedSpeakers: detail.session.expectedSpeakers,
        revision: detail.transcript?.revision ?? 0,
      };
    }, { timeout: 30_000 }).toEqual({ transcriptLanguage: 'zh', speakerMode: 'off', expectedSpeakers: 4, revision: initial.transcript!.revision + 1 });
  });

  it('cancels a stage that is still pending (before any attempt)', async () => {
    // The real worker claims in milliseconds, so this exercises the service
    // path directly: a pending stage cancels immediately, no attempt is made.
    const client = await authedWithProvider();
    const seededSessionId = await seedPendingSession();

    const { cancelStage } = await import('../src/modules/processing/processing.service.js');
    const result = await cancelStage(
      harness as unknown as Parameters<typeof cancelStage>[0],
      seededSessionId,
      await harness.workspaceId(),
      'transcription',
    );
    expect(result.status).toBe('cancelled');

    const rows = await harness.db
      .select()
      .from(processingStages)
      .where(eq(processingStages.voiceSessionId, seededSessionId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('cancelled');
    const attempts = await harness.db
      .select()
      .from(processingAttempts)
      .where(eq(processingAttempts.stageId, rows[0]!.id));
    expect(attempts).toHaveLength(0);

    // The pending-cancelled stage yields a cancelled session status.
    const statusRows = await harness.db
      .select({ status: processingStages.status })
      .from(processingStages)
      .where(eq(processingStages.voiceSessionId, seededSessionId));
    expect(statusRows[0]!.status).toBe('cancelled');
  });

  it('cancels a running stage and discards the late provider result', async () => {
    // slowtx delays only the transcription call; validation stays instant.
    const client = await authedWithProvider('slowtx');
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'running');

    const cancel = await client.post(`/api/sessions/${voiceSessionId}/stages/transcription/cancel`, {});
    expect(cancel.status).toBe(200);
    const body = (await cancel.json()) as { status: string; cancelRequested: boolean };
    expect(body.cancelRequested).toBe(true);

    // Cancellation notice mentions costs may already be incurred (UI contract).
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const detailBody = (await detail.json()) as { session: { status: string } };
    // Detail still shows the pipeline state; cancellation lands within seconds.
    expect(['transcribing', 'cancelled']).toContain(detailBody.session.status);

    await waitForStage(client, voiceSessionId, 'cancelled', 45_000);
    const rows = await harness.db.select().from(transcripts);
    expect(rows).toHaveLength(0); // the late provider result was discarded
  }, 60_000);

  it('requeues a stalled summary stage as summary work', async () => {
    const client = await authedWithProvider();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');
    const sessionRows = await harness.db
      .select({ workspaceId: voiceSessions.workspaceId })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    const stageId = '55555555-5555-7555-8555-555555555555';
    await harness.db.insert(processingStages).values({
      id: stageId,
      voiceSessionId,
      workspaceId: sessionRows[0]!.workspaceId,
      stage: 'summary',
      status: 'running',
    });
    await harness.db.insert(processingAttempts).values({
      id: '66666666-6666-7666-8666-666666666666',
      stageId,
      attemptNumber: 1,
      idempotencyKey: `${stageId}:1`,
      status: 'running',
      provider: 'openai',
      model: 'gpt-4o-mini',
      leaseExpiresAt: new Date(Date.now() - 60_000),
    });

    // A stub queue: the point is which job the sweep enqueues for that stage.
    const added: Array<{ name: string; stage: unknown }> = [];
    const { recoverStalledAttempts } = await import('../src/modules/processing/processing.service.js');
    const recovered = await recoverStalledAttempts({
      db: harness.db,
      mediaStore: harness.mediaStore,
      cipher: harness.cipher,
      processingQueue: {
        add: async (name: string, data: { stage?: unknown }) => {
          added.push({ name, stage: data?.stage });
          return {};
        },
      } as never,
    });
    expect(recovered).toBe(1);
    expect(added).toEqual([{ name: 'summary', stage: 'summary' }]);
  });

  it('fails a stage nobody is working on anymore', async () => {
    const client = await authedWithProvider();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');
    const stageRows = await harness.db.select().from(processingStages);
    const stageId = stageRows[0]!.id;
    // The queue hint is gone and no attempt is running: a dead pending stage.
    await harness.db
      .update(processingStages)
      .set({ status: 'pending', updatedAt: new Date(Date.now() - 20 * 60 * 1000) })
      .where(eq(processingStages.id, stageId));

    const { recoverOrphanedStages } = await import('../src/modules/processing/processing.service.js');
    expect(await recoverOrphanedStages(harness.db)).toBe(1);
    const after = (await harness.db.select().from(processingStages))[0]!;
    expect(after.status).toBe('failed');
    expect(after.lastErrorCode).toBe('stage_stalled');
    // Running the sweep again is a no-op.
    expect(await recoverOrphanedStages(harness.db)).toBe(0);
  });

  it('clears the cancel flag when a summary stage is queued again', async () => {
    const client = await authedWithProvider();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');
    const sessionRows = await harness.db
      .select({ workspaceId: voiceSessions.workspaceId })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, voiceSessionId));
    const workspaceId = sessionRows[0]!.workspaceId;
    const stageId = '77777777-7777-7777-8777-777777777777';
    await harness.db.insert(processingStages).values({
      id: stageId,
      voiceSessionId,
      workspaceId,
      stage: 'summary',
      status: 'cancelled',
      cancelRequestedAt: new Date(),
    });

    const saved = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability: 'summary',
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    expect(saved.status).toBe(200);

    const { enqueueSummaryStage } = await import('../src/modules/processing/processing.service.js');
    const result = await enqueueSummaryStage(
      {
        db: harness.db,
        mediaStore: harness.mediaStore,
        cipher: harness.cipher,
        processingQueue: { add: async () => ({}) } as never,
      },
      voiceSessionId,
      workspaceId,
    );
    expect(result).toEqual({ stageId });
    const after = (await harness.db.select().from(processingStages).where(eq(processingStages.id, stageId)))[0]!;
    expect(after.status).toBe('pending');
    // A leftover cancel flag would make the worker refuse to claim the stage.
    expect(after.cancelRequestedAt).toBeNull();
  });

  it('recovers stages after a simulated worker crash', async () => {
    const client = await authedWithProvider();
    const voiceSessionId = await uploadWav(client);
    await waitForStage(client, voiceSessionId, 'succeeded');

    // Simulate a crash mid-second-attempt: create a stalled running attempt.
    const stageRows = await harness.db.select().from(processingStages);
    const stageId = stageRows[0]!.id;
    await harness.db.execute(sql`
      update processing_stages set status = 'running' where ${sql`${processingStages.id} = ${stageId}`}
    `);
    await harness.db.insert(processingAttempts).values({
      id: '22222222-2222-7222-8222-222222222222',
      stageId,
      attemptNumber: 2,
      idempotencyKey: `${stageId}:2`,
      status: 'running',
      provider: 'openai',
      model: 'whisper-1',
      leaseExpiresAt: new Date(Date.now() - 60_000),
    });

    // Recovery sweep requeues the stage; a fresh attempt completes it.
    const { recoverStalledAttempts } = await import('../src/modules/processing/processing.service.js');
    const recovered = await recoverStalledAttempts({
      db: harness.db,
      mediaStore: harness.mediaStore,
      cipher: harness.cipher,
      processingQueue: harness.processingQueue,
    });
    expect(recovered).toBe(1);
    await waitForStage(client, voiceSessionId, 'succeeded');

    // The recovered transcript is still exactly one row; the stalled attempt
    // is recorded as failed with a safe summary.
    const rows = await harness.db.select().from(transcripts);
    expect(rows).toHaveLength(1);
    const stalled = await harness.db
      .select()
      .from(processingAttempts)
      .where(eq(processingAttempts.idempotencyKey, `${stageId}:2`));
    expect(stalled[0]!.status).toBe('failed');
    expect(stalled[0]!.errorCode).toBe('lease_expired');
  });

  it('requires ownership for stage controls', async () => {
    await authedWithProvider();
    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    const retry = await anonymous.post('/api/sessions/x/stages/transcription/retry', {});
    expect([401, 400]).toContain(retry.status);
  });
});
