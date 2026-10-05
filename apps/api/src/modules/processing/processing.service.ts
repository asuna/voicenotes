import { and, eq, sql } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import {
  AppError,
  ErrorCode,
  type ProviderSnapshot,
  type StageKind,
  type StageStatus,
  type TranscriptionResult,
} from '@voicenotes/domain';
import {
  processingAttempts,
  processingStages,
  recordings,
  speakers,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import type { AppDeps } from '../../app-deps.js';
import { getTranscriptionAdapter } from './transcription-adapters.js';
import type { ProcessingJobData } from '@voicenotes/queue';

const LEASE_MS = 5 * 60 * 1000;

/** Creates (once) the transcription stage when an upload completes. */
export async function ensureTranscriptionStage(
  db: Db,
  input: { voiceSessionId: string; workspaceId: string; snapshot: ProviderSnapshot },
): Promise<string> {
  const existing = await db
    .select({ id: processingStages.id })
    .from(processingStages)
    .where(
      and(
        eq(processingStages.voiceSessionId, input.voiceSessionId),
        eq(processingStages.stage, 'transcription'),
      ),
    )
    .limit(1);
  if (existing[0]) return existing[0].id;

  const id = crypto.randomUUID();
  await db
    .insert(processingStages)
    .values({
      id,
      voiceSessionId: input.voiceSessionId,
      workspaceId: input.workspaceId,
      stage: 'transcription',
      status: 'pending',
      providerSnapshot: input.snapshot,
    })
    .onConflictDoNothing();
  return id;
}

export async function enqueueTranscriptionStage(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
): Promise<void> {
  const resolved = await (async () => {
    const { resolveProviderConfig } = await import('../providers/provider.service.js');
    return resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'transcription');
  })();
  if (!resolved) {
    // Completion paths already refuse uploads without a provider; this guards
    // configuration removed in between.
    throw new AppError(ErrorCode.ProviderNotConfigured, 'No transcription provider is configured.');
  }
  const snapshot: ProviderSnapshot = {
    provider: resolved.meta.provider,
    model: resolved.meta.model,
    baseUrl: resolved.meta.baseUrl,
  };
  const stageId = await ensureTranscriptionStage(deps.db, {
    voiceSessionId,
    workspaceId,
    snapshot,
  });
  await deps.processingQueue.add(
    'transcription',
    { idempotencyKey: `${stageId}`, stageId, voiceSessionId, stage: 'transcription' } satisfies ProcessingJobData,
    { jobId: stageId, removeOnComplete: 100, removeOnFail: 100 },
  );
}

export interface StageExecutionDeps {
  db: Db;
  mediaStore: AppDeps['mediaStore'];
  cipher: AppDeps['cipher'];
}

/**
 * Claims a pending stage (compare-and-set), runs the provider adapter with a
 * lease, and writes success/failure with idempotent, CAS-guarded transitions.
 * Duplicate deliveries and late results can never double-write a transcript.
 */
export async function executeProcessingJob(deps: StageExecutionDeps, job: ProcessingJobData): Promise<void> {
  const { db, mediaStore, cipher } = deps;
  const debugLog = (event: string, extra: Record<string, unknown> = {}): void => {
    if (process.env.VN_DEBUG_PROCESSING === 'true') {
      console.log(JSON.stringify({ event, stageId: job.stageId, ...extra }));
    }
  };
  debugLog('job_start');

  const stageRows = await db
    .select()
    .from(processingStages)
    .where(eq(processingStages.id, job.stageId))
    .limit(1);
  const stage = stageRows[0];
  if (!stage) return;

  // CAS claim: only a pending/failed stage transitions to running here.
  const claimed = await db
    .update(processingStages)
    .set({ status: 'running', updatedAt: new Date() })
    .where(
      and(
        eq(processingStages.id, stage.id),
        sql`${processingStages.status} in ('pending','failed')`,
      ),
    )
    .returning({ id: processingStages.id });
  if (claimed.length === 0) return; // already running/finished: duplicate delivery

  const attemptNumber = stage.attemptsCount + 1;
  const now = new Date();
  const idempotencyKey = `${stage.id}:${attemptNumber}`;
  const snapshot = stage.providerSnapshot as ProviderSnapshot;
  debugLog('claimed', { attemptNumber });

  await db.insert(processingAttempts).values({
    id: crypto.randomUUID(),
    stageId: stage.id,
    attemptNumber,
    idempotencyKey,
    status: 'running',
    provider: snapshot.provider ?? 'unknown',
    model: snapshot.model ?? 'unknown',
    baseUrl: snapshot.baseUrl ?? null,
    leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
    heartbeatAt: now,
    startedAt: now,
  });

  const finishAttempt = async (status: 'succeeded' | 'failed', errorCode?: string, errorSummary?: string) => {
    await db
      .update(processingAttempts)
      .set({
        status,
        errorCode: errorCode ?? null,
        errorSummary: errorSummary ?? null,
        finishedAt: new Date(),
      })
      .where(eq(processingAttempts.idempotencyKey, idempotencyKey));
  };

  try {
    const resolved = await (async () => {
      const { resolveProviderConfig } = await import('../providers/provider.service.js');
      return resolveProviderConfig(db, cipher, stage.workspaceId, 'transcription');
    })();
    if (!resolved) {
      throw new ProviderStageFailure('provider_not_configured', 'No transcription provider is configured.');
    }

    const adapter = getTranscriptionAdapter(resolved.meta.provider);
    if (!adapter) {
      throw new ProviderStageFailure('provider_invalid_request', 'Provider has no transcription adapter.');
    }

    const recordingRows = await db
      .select({ storageKey: recordings.storageKey })
      .from(recordings)
      .where(eq(recordings.voiceSessionId, stage.voiceSessionId))
      .limit(1);
    const storageKey = recordingRows[0]?.storageKey;
    if (!storageKey) {
      throw new ProviderStageFailure('internal_error', 'Recording is missing for this session.');
    }

    const sessionRows = await db
      .select({ transcriptLanguage: voiceSessions.transcriptLanguage })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, stage.voiceSessionId))
      .limit(1);

    debugLog('calling_adapter', { provider: resolved.meta.provider, model: resolved.meta.model });
    const result: TranscriptionResult = await adapter.transcribe({
      audioPath: mediaStore.localPath(storageKey),
      model: resolved.meta.model,
      baseUrl: resolved.meta.baseUrl ?? defaultBaseUrl(resolved.meta.provider),
      credential: resolved.credential ?? '',
      language: sessionRows[0]?.transcriptLanguage ?? 'auto',
      options: resolved.meta.options,
      timeoutMs: 10 * 60 * 1000,
    });

    debugLog('adapter_returned', { segments: result.segments.length });
    // Idempotent success write: if a transcript already exists (duplicate
    // delivery racing a completed attempt), keep it and just mark success.
    await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: transcripts.id })
        .from(transcripts)
        .where(eq(transcripts.voiceSessionId, stage.voiceSessionId))
        .limit(1);
      if (existing.length === 0) {
        const transcriptId = crypto.randomUUID();
        await tx.insert(transcripts).values({
          id: transcriptId,
          voiceSessionId: stage.voiceSessionId,
          workspaceId: stage.workspaceId,
          language: result.language,
          provider: resolved.meta.provider,
          model: resolved.meta.model,
        });

        const speakerLabels = [...new Set(result.segments.map((s) => s.speakerLabel ?? 'speaker_1'))];
        const speakerIds = new Map<string, string>();
        for (const [index, label] of speakerLabels.entries()) {
          const speakerId = crypto.randomUUID();
          speakerIds.set(label, speakerId);
          await tx.insert(speakers).values({
            id: speakerId,
            voiceSessionId: stage.voiceSessionId,
            providerLabel: label,
            sortOrder: index,
          });
        }

        const segmentRows = result.segments.map((segment, index) => ({
          id: crypto.randomUUID(),
          transcriptId,
          speakerId: segment.speakerLabel ? (speakerIds.get(segment.speakerLabel) ?? null) : null,
          seq: index,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
        }));
        if (segmentRows.length > 0) {
          await tx.insert(transcriptSegments).values(segmentRows);
        }
      }

      await tx
        .update(processingStages)
        .set({ status: 'succeeded', updatedAt: new Date() })
        .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
    });
    await finishAttempt('succeeded');
    debugLog('succeeded');
  } catch (error) {
    debugLog('failed', { code: (error as { stageErrorCode?: string }).stageErrorCode });
    const stageError = error as { stageErrorCode?: string; message?: string };
    const errorCode = stageError.stageErrorCode ?? 'internal_error';
    // Summary stays safe: error text we generate, never provider bodies.
    const summary = stageError.message ?? 'Processing failed.';
    await finishAttempt('failed', errorCode, summary);
    await db
      .update(processingStages)
      .set({
        status: 'failed',
        lastErrorCode: errorCode,
        lastErrorSummary: summary,
        attemptsCount: attemptNumber,
        updatedAt: new Date(),
      })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
  }
}

class ProviderStageFailure extends Error {
  constructor(readonly stageErrorCode: string, message: string) {
    super(message);
  }
}

function defaultBaseUrl(provider: string): string {
  return provider === 'openai' ? 'https://api.openai.com/v1' : '';
}

/** Loads stage summaries used for derived session status. */
export async function loadStageStatuses(
  db: Db,
  voiceSessionId: string,
): Promise<{ transcription: { status: StageStatus } | null; summary: { status: StageStatus } | null }> {
  const rows = await db
    .select({ stage: processingStages.stage, status: processingStages.status })
    .from(processingStages)
    .where(eq(processingStages.voiceSessionId, voiceSessionId));
  const pick = (kind: StageKind) => {
    const row = rows.find((candidate) => candidate.stage === kind);
    return row ? { status: row.status as StageStatus } : null;
  };
  return { transcription: pick('transcription'), summary: pick('summary') };
}
