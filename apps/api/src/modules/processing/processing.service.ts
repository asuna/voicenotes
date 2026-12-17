import { and, eq, gt, lt, sql } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import {
  AppError,
  ErrorCode,
  newId,
  type ProviderSnapshot,
  type ProviderRole,
  type MindMapNode,
  type ImageSummaryDraft,
  type SpeakerNameGuess,
  type StageKind,
  type StageStatus,
  type TranscriptionResult,
  type SpeakerMode,
  type TranscriptLanguage,
  type SummaryResult,
} from '@voicenotes/domain';
import {
  imageSummaries,
  mindMaps,
  notePreviews,
  workspaceSettings,
  notes,
  processingAttempts,
  processingStages,
  recordings,
  speakers,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { providerTimeouts } from '../../lib/provider-timeouts.js';
import {
  isProviderFailure,
  isRetryableProviderError,
  summaryFallbackPolicy,
  transcriptionFallbackPolicy,
} from '../../lib/provider-fallback.js';
import type { AppDeps } from '../../app-deps.js';
import { ProviderStageError, getTranscriptionAdapter } from './transcription-adapters.js';
import { getSummaryAdapter } from './summary-adapters.js';
import { correctTranscriptWithLlm } from './transcript-correction.js';
import { reindexSession } from '../discovery/discovery.routes.js';
import { createNotification } from '../notifications/notification.routes.js';
import { captureVersion } from '../versions/version.service.js';
import { attachMindMapTimestamps, projectNote, type NoteBlock } from '@voicenotes/domain';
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

  const id = newId();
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
    role: 'primary',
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
  processingQueue: AppDeps['processingQueue'];
}

/**
 * Claims a pending stage (compare-and-set), runs the provider adapter with a
 * lease, and writes success/failure with idempotent, CAS-guarded transitions.
 * Duplicate deliveries and late results can never double-write a transcript.
 */
export async function executeProcessingJob(deps: StageExecutionDeps, job: ProcessingJobData): Promise<void> {
  if (job.stage === 'summary') {
    return executeSummaryJob(deps, job);
  }
  return executeTranscriptionJob(deps, job);
}

async function executeSummaryJob(deps: StageExecutionDeps, job: ProcessingJobData): Promise<void> {
  // The stage row's purpose decides the destination: preview-purpose stages
  // write a note_previews candidate; current-purpose stages write the note.
  const stageRows = await deps.db
    .select({ purpose: processingStages.purpose })
    .from(processingStages)
    .where(eq(processingStages.id, job.stageId))
    .limit(1);
  const purpose = stageRows[0]?.purpose === 'preview' ? 'preview' : 'current';
  return runSummaryStage(deps, job, purpose);
}

async function runSummaryStage(
  deps: StageExecutionDeps,
  job: ProcessingJobData,
  purpose: 'current' | 'preview',
): Promise<void> {
  const { db, cipher } = deps;
  const debugLog = (event: string, extra: Record<string, unknown> = {}): void => {
    if (process.env.VN_DEBUG_PROCESSING === 'true') {
      console.log(JSON.stringify({ event, stageId: job.stageId, ...extra }));
    }
  };

  const stageRows = await db
    .select()
    .from(processingStages)
    .where(eq(processingStages.id, job.stageId))
    .limit(1);
  const stage = stageRows[0];
  if (!stage) return;

  const claimed = await db
    .update(processingStages)
    .set({
      status: 'running',
      attemptsCount: sql`${processingStages.attemptsCount} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(processingStages.id, stage.id),
        sql`${processingStages.status} = 'pending'`,
        sql`${processingStages.cancelRequestedAt} is null`,
      ),
    )
    .returning({ id: processingStages.id, attemptsCount: processingStages.attemptsCount });
  if (claimed.length === 0) return;

  const attemptNumber = claimed[0]!.attemptsCount;
  const now = new Date();
  const idempotencyKey = `${stage.id}:${attemptNumber}`;
  const snapshot = stage.providerSnapshot as ProviderSnapshot;
  const insertedAttempt = await db
    .insert(processingAttempts)
    .values({
      id: newId(),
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
    })
    .onConflictDoNothing()
    .returning({ id: processingAttempts.id });
  if (insertedAttempt.length === 0) {
    await db
      .update(processingStages)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
    return;
  }

  const finishAttempt = async (status: 'succeeded' | 'failed' | 'superseded', errorCode?: string, errorSummary?: string) => {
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

  const cancelController = new AbortController();
  const heartbeat = setInterval(() => {
    void db
      .update(processingAttempts)
      .set({ heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now() + LEASE_MS) })
      .where(eq(processingAttempts.idempotencyKey, idempotencyKey))
      .catch(() => undefined);
    void db
      .select({ cancelRequestedAt: processingStages.cancelRequestedAt })
      .from(processingStages)
      .where(eq(processingStages.id, stage.id))
      .limit(1)
      .then((rows) => {
        if (rows[0]?.cancelRequestedAt) cancelController.abort();
      })
      .catch(() => undefined);
  }, 2_000);
  const stopHeartbeat = (): void => clearInterval(heartbeat);

  try {
    const role: ProviderRole = snapshot.role === 'fallback' ? 'fallback' : 'primary';
    const resolved = await (async () => {
      const { resolveProviderConfig } = await import('../providers/provider.service.js');
      return resolveProviderConfig(db, cipher, stage.workspaceId, 'summary', role);
    })();
    if (!resolved) {
      throw new ProviderStageFailure('provider_not_configured', 'No summary provider is configured.');
    }
    const adapter = getSummaryAdapter(resolved.meta.provider);
    if (!adapter) {
      throw new ProviderStageFailure('provider_invalid_request', 'Provider has no summary adapter.');
    }

    // The note summarizes the CURRENT transcript revision.
    const transcriptRows = await db
      .select({
        id: transcripts.id,
        revision: transcripts.revision,
        provider: transcripts.provider,
        model: transcripts.model,
      })
      .from(transcripts)
      .where(eq(transcripts.voiceSessionId, stage.voiceSessionId))
      .limit(1);
    const transcript = transcriptRows[0];
    if (!transcript) {
      throw new ProviderStageFailure('provider_invalid_request', 'No transcript to summarize.');
    }
    const segments = await db
      .select({
        text: transcriptSegments.text,
        startMs: transcriptSegments.startMs,
        speakerLabel: speakers.providerLabel,
        speakerName: speakers.displayName,
      })
      .from(transcriptSegments)
      .leftJoin(speakers, eq(speakers.id, transcriptSegments.speakerId))
      .where(eq(transcriptSegments.transcriptId, transcript.id))
      .orderBy(transcriptSegments.seq);
    const transcriptText = segments
      .map((segment) => `[${segment.speakerName ?? segment.speakerLabel ?? 'speaker'}] ${segment.text}`)
      .join('\n');
    const sessionRows = await db
      .select({ noteLanguage: voiceSessions.noteLanguage })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, stage.voiceSessionId))
      .limit(1);

    // Terms are read now, not snapshotted: regenerating a note for a session
    // transcribed earlier still sees hotwords added since.
    const workspaceTerms = await loadWorkspaceTerms(db, stage.workspaceId);
    // The card already stored for this session: its layout and palette are
    // handed to the summarizer so a regenerated card looks different.
    const previousPosterRows = await db
      .select({ poster: imageSummaries.poster })
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, stage.voiceSessionId))
      .limit(1);
    const previousPoster = (previousPosterRows[0]?.poster ?? null) as ImageSummaryDraft | null;

    debugLog('calling_summary_adapter', { provider: resolved.meta.provider, model: resolved.meta.model, role });
    const draft = await adapter.summarize({
      transcriptText,
      noteLanguage: sessionRows[0]?.noteLanguage ?? null,
      ...(workspaceTerms ? { workspaceTerms } : {}),
      ...(previousPoster ? { previousPoster } : {}),
      model: resolved.meta.model,
      baseUrl: resolved.meta.baseUrl ?? defaultBaseUrl(resolved.meta.provider),
      credential: resolved.credential ?? '',
      timeoutMs: providerTimeouts().summaryMs,
      signal: cancelController.signal,
    });
    stopHeartbeat();
    debugLog('summary_adapter_returned', { blocks: draft.blocks.length });
    // Anchor outline nodes to the recording while the segments are at hand:
    // each node links to the earliest transcript segment containing its label.
    const mindMapRoot = draft.mindMap ? attachMindMapTimestamps(draft.mindMap.root, segments) : null;

    let discarded = false;
    await db.transaction(async (tx) => {
      const stageNow = await tx
        .select()
        .from(processingStages)
        .where(eq(processingStages.id, stage.id))
        .for('update')
        .limit(1);
      if (!stageNow[0] || stageNow[0].status !== 'running' || stageNow[0].cancelRequestedAt !== null) {
        discarded = true;
        return;
      }
      const projections = projectNote(draft.blocks as NoteBlock[]);
      if (purpose === 'preview') {
        // Write the candidate into the active (generating) preview only — the
        // stage row is reused across previews and older ones are closed.
        await tx
          .update(notePreviews)
          .set({
            status: 'ready',
            candidateTitle: draft.title,
            candidateBlocks: draft.blocks,
            candidateMarkdown: projections.markdown,
            sourceTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
            suggestedSessionTitle: draft.title,
            processedAt: new Date(),
          })
          .where(
            and(eq(notePreviews.stageId, stage.id), eq(notePreviews.status, 'generating')),
          );
        // The mind map tracks the transcript, not the accepted note: a fresh
        // preview (same transcript) refreshes it immediately.
        if (draft.mindMap) {
          await upsertMindMap(tx, {
            voiceSessionId: stage.voiceSessionId,
            workspaceId: stage.workspaceId,
            root: mindMapRoot!,
            generatedFromTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          });
        }
        // The poster rides along the same way: refreshed with every preview
        // run so the card never lags the transcript.
        if (draft.imageSummary) {
          await upsertImageSummary(tx, {
            voiceSessionId: stage.voiceSessionId,
            workspaceId: stage.workspaceId,
            poster: draft.imageSummary,
            generatedFromTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          });
        }
      } else {
        const createdNote = await tx
          .insert(notes)
          .values({
            id: newId(),
            voiceSessionId: stage.voiceSessionId,
            workspaceId: stage.workspaceId,
            title: draft.title,
            blocks: draft.blocks,
            markdown: projections.markdown,
            plaintext: projections.plaintext,
            generatedFromTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          })
          .onConflictDoNothing()
          .returning({ id: notes.id });
        if (createdNote[0]) {
          await captureVersion(tx, {
            workspaceId: stage.workspaceId,
            voiceSessionId: stage.voiceSessionId,
            kind: 'note',
            source: 'generated',
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          });
        }
        // The mind map rides the summary call: outline of the same transcript,
        // revision bumped on every regeneration (one row per session).
        if (draft.mindMap) {
          await upsertMindMap(tx, {
            voiceSessionId: stage.voiceSessionId,
            workspaceId: stage.workspaceId,
            root: mindMapRoot!,
            generatedFromTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          });
        }
        // The poster rides the summary call like the mind map: short lines for
        // the shareable card, revision bumped on every regeneration.
        if (draft.imageSummary) {
          await upsertImageSummary(tx, {
            voiceSessionId: stage.voiceSessionId,
            workspaceId: stage.workspaceId,
            poster: draft.imageSummary,
            generatedFromTranscriptRevision: transcript.revision,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
          });
        }
      }
      // The same call also names speakers and proposes a session title. Both
      // are best-effort metadata, so they are written after the note and never
      // override anything a person set.
      await applySpeakerNameGuesses(tx, stage.voiceSessionId, draft.speakerNames);
      if (purpose === 'current') {
        await applyModelSessionTitle(tx, stage.voiceSessionId, draft.title);
      }

      await tx
        .update(processingStages)
        .set({ status: 'succeeded', updatedAt: new Date() })
        .where(eq(processingStages.id, stage.id));
    });
    if (discarded) {
      await db
        .update(processingAttempts)
        .set({ status: 'superseded', finishedAt: new Date() })
        .where(eq(processingAttempts.idempotencyKey, idempotencyKey));
      await db
        .update(processingStages)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
      // A cancelled preview has no candidate to compare, and leaving the row
      // 'generating' would freeze the panel and block the next request.
      await closeGeneratingPreview(db, stage.id);
      return;
    }
    await finishAttempt('succeeded');
    await reindexSession(db, stage.voiceSessionId, stage.workspaceId);
    debugLog('summary_succeeded');
  } catch (error) {
    stopHeartbeat();
    const stageError = error as {
      stageErrorCode?: string;
      message?: string;
      detail?: string;
    };
    const errorCode = stageError.stageErrorCode ?? 'internal_error';
    // The detail is a network/diagnostic code we produced (ECONNRESET, ...),
    // never a provider body; it makes "could not be reached" actionable.
    const base = stageError.message ?? 'Processing failed.';
    const summary = stageError.detail ? `${base} (${stageError.detail})` : base;
    await finishAttempt('failed', errorCode, summary);
    // A cancellation request that landed while the call ran wins over any
    // retry: the stage must end cancelled, not pending.
    const cancelRows = await db
      .select({ cancelRequestedAt: processingStages.cancelRequestedAt })
      .from(processingStages)
      .where(eq(processingStages.id, stage.id))
      .limit(1);
    if (cancelRows[0]?.cancelRequestedAt) {
      await db
        .update(processingStages)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
      await closeGeneratingPreview(db, stage.id);
      debugLog('cancelled_midflight');
      return;
    }

    // Retry the primary, or hand the run to the fallback provider. Only a
    // stage that has no next attempt reaches the failure path below.
    const decision = await planSummaryRetry(deps, stage, snapshot, errorCode);
    if (decision.retry) {
      const requeued = await db
        .update(processingStages)
        .set({
          status: 'pending',
          failureCount: stage.failureCount + 1,
          providerSnapshot: decision.snapshot,
          lastErrorCode: errorCode,
          lastErrorSummary: summary,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(processingStages.id, stage.id),
            sql`${processingStages.status} = 'running'`,
            sql`${processingStages.cancelRequestedAt} is null`,
          ),
        )
        .returning({ id: processingStages.id });
      if (requeued.length > 0) {
        debugLog('retry_scheduled', {
          provider: decision.snapshot.provider,
          role: decision.snapshot.role ?? 'primary',
          failures: stage.failureCount + 1,
          delayMs: decision.delayMs,
        });
        await deps.processingQueue.add(
          'summary',
          {
            idempotencyKey: `${stage.id}:retry:${attemptNumber}`,
            stageId: stage.id,
            voiceSessionId: stage.voiceSessionId,
            stage: 'summary',
          } satisfies ProcessingJobData,
          { delay: decision.delayMs, removeOnComplete: 100, removeOnFail: 100 },
        );
        return;
      }
    }
    await db
      .update(processingStages)
      .set({
        status: 'failed',
        lastErrorCode: errorCode,
        lastErrorSummary: summary,
        updatedAt: new Date(),
      })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
    // The preview row is written by the request and only closed on success, so
    // a failure has to close it too: otherwise the panel keeps saying it is
    // generating, the retry is refused as preview_active, and only the hourly
    // prune would free it.
    await closeGeneratingPreview(db, stage.id);
    await createNotification(db, {
      workspaceId: stage.workspaceId,
      voiceSessionId: stage.voiceSessionId,
      kind: 'note_failed',
      dedupeKey: `stage_failed:${stage.id}:${attemptNumber}`,
      title: '摘要生成失败',
      summary: `${errorCode}: ${summary}`,
    });
  }
}

/** The workspace's terminology list (newline-separated hotwords), if any. */
async function loadWorkspaceTerms(db: Db, workspaceId: string): Promise<string | undefined> {
  const rows = await db
    .select({ hotwords: workspaceSettings.hotwords })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  return rows[0]?.hotwords.trim() || undefined;
}

/**
 * Fills in speaker names the summary model inferred from the transcript text.
 * Only unnamed speakers are touched: once a person renames a speaker that name
 * is final, so later guesses slide off it. Labels the model invented (no such
 * speaker in this session) are ignored.
 */
async function applySpeakerNameGuesses(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  voiceSessionId: string,
  guesses: SpeakerNameGuess[] | undefined,
): Promise<void> {
  if (!guesses?.length) return;
  const rows = await tx
    .select({
      id: speakers.id,
      providerLabel: speakers.providerLabel,
      displayName: speakers.displayName,
    })
    .from(speakers)
    .where(eq(speakers.voiceSessionId, voiceSessionId));
  const unnamed = new Map<string, string>();
  for (const row of rows) {
    if (!row.displayName) unnamed.set(row.providerLabel, row.id);
  }
  for (const guess of guesses) {
    const speakerId = unnamed.get(guess.label);
    if (!speakerId) continue;
    unnamed.delete(guess.label);
    await tx.update(speakers).set({ displayName: guess.name }).where(eq(speakers.id, speakerId));
  }
}

/**
 * Records the model's session-title suggestion and, unless a person already
 * renamed the session, adopts it. A manual rename (titleEditedAt) is final:
 * regenerating notes later only refreshes modelSuggestedTitle.
 */
async function applyModelSessionTitle(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  voiceSessionId: string,
  title: string,
): Promise<void> {
  const rows = await tx
    .select({ titleEditedAt: voiceSessions.titleEditedAt })
    .from(voiceSessions)
    .where(eq(voiceSessions.id, voiceSessionId))
    .limit(1);
  const current = rows[0];
  if (!current) return;
  await tx
    .update(voiceSessions)
    .set({
      modelSuggestedTitle: title,
      ...(current.titleEditedAt ? {} : { title }),
      updatedAt: new Date(),
    })
    .where(eq(voiceSessions.id, voiceSessionId));
}

async function executeTranscriptionJob(deps: StageExecutionDeps, job: ProcessingJobData): Promise<void> {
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

  // CAS claim: only a pending stage transitions to running here. Cancelled or
  // cancelled-requested stages are never picked up by a stale queue hint.
  const claimed = await db
    .update(processingStages)
    .set({
      status: 'running',
      attemptsCount: sql`${processingStages.attemptsCount} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(processingStages.id, stage.id),
        sql`${processingStages.status} = 'pending'`,
        sql`${processingStages.cancelRequestedAt} is null`,
      ),
    )
    .returning({ id: processingStages.id, attemptsCount: processingStages.attemptsCount });
  if (claimed.length === 0) return; // already running/finished/cancelled: duplicate delivery

  const attemptNumber = claimed[0]!.attemptsCount;
  const now = new Date();
  const idempotencyKey = `${stage.id}:${attemptNumber}`;
  const snapshot = stage.providerSnapshot as ProviderSnapshot;
  debugLog('claimed', { attemptNumber });

  const insertedAttempt = await db
    .insert(processingAttempts)
    .values({
      id: newId(),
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
    })
    .onConflictDoNothing()
    .returning({ id: processingAttempts.id });
  if (insertedAttempt.length === 0) {
    // Duplicate delivery of an already-attempted key: leave the stage alone.
    await db
      .update(processingStages)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
    return;
  }

  // Cooperative cancellation + lease heartbeat for the duration of the call.
  const cancelController = new AbortController();
  const heartbeat = setInterval(() => {
    void db
      .update(processingAttempts)
      .set({ heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now() + LEASE_MS) })
      .where(eq(processingAttempts.idempotencyKey, idempotencyKey))
      .catch(() => undefined);
    void db
      .select({ cancelRequestedAt: processingStages.cancelRequestedAt })
      .from(processingStages)
      .where(eq(processingStages.id, stage.id))
      .limit(1)
      .then((rows) => {
        if (rows[0]?.cancelRequestedAt) cancelController.abort();
      })
      .catch(() => undefined);
  }, 2_000);
  const stopHeartbeat = (): void => clearInterval(heartbeat);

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
    // The snapshot names the slot this attempt runs: a run handed over to the
    // fallback keeps using it until a manual retry starts over.
    const role: ProviderRole = snapshot.role === 'fallback' ? 'fallback' : 'primary';
    const resolved = await (async () => {
      const { resolveProviderConfig } = await import('../providers/provider.service.js');
      return resolveProviderConfig(db, cipher, stage.workspaceId, 'transcription', role);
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
      .select({
        transcriptLanguage: voiceSessions.transcriptLanguage,
        speakerMode: voiceSessions.speakerMode,
        expectedSpeakers: voiceSessions.expectedSpeakers,
      })
      .from(voiceSessions)
      .where(eq(voiceSessions.id, stage.voiceSessionId))
      .limit(1);

    debugLog('calling_adapter', { provider: resolved.meta.provider, model: resolved.meta.model, role });
    let result: TranscriptionResult;
    let workspaceTerms = '';
    try {
      // Read at execution time: a session retranscribed after the workspace
      // added terms must be biased with the current list.
      const hotwords = await loadWorkspaceTerms(db, stage.workspaceId);
      workspaceTerms = hotwords ?? '';
      result = await adapter.transcribe({
        audioPath: mediaStore.localPath(storageKey),
        model: resolved.meta.model,
        baseUrl: resolved.meta.baseUrl ?? defaultBaseUrl(resolved.meta.provider),
        credential: resolved.credential ?? '',
        language: sessionRows[0]?.transcriptLanguage ?? 'auto',
        ...(hotwords ? { hotwords } : {}),
        options: {
          ...resolved.meta.options,
          ...(sessionRows[0]?.speakerMode === 'on' ? { diarize: true } : {}),
          ...(sessionRows[0]?.speakerMode === 'off' ? { diarize: false } : {}),
          ...(sessionRows[0]?.expectedSpeakers !== null && sessionRows[0]?.expectedSpeakers !== undefined
            ? { expectedSpeakers: sessionRows[0].expectedSpeakers }
            : {}),
        },
        timeoutMs: providerTimeouts().transcriptionMs,
        signal: cancelController.signal,
      });
      if (workspaceTerms) {
        try {
          result = await correctTranscriptWithLlm(
            { db, cipher },
            stage.workspaceId,
            result,
            workspaceTerms,
            cancelController.signal,
          );
          debugLog('transcript_correction_done');
        } catch (error) {
          if (cancelController.signal.aborted) throw error;
          debugLog('transcript_correction_skipped', {
            reason: (error as { stageErrorCode?: string }).stageErrorCode ?? 'internal_error',
          });
        }
      }
    } catch (error) {
      // A cancel request converts an in-flight call into stage_cancelled.
      const stageRowsNow = await db
        .select({ cancelRequestedAt: processingStages.cancelRequestedAt })
        .from(processingStages)
        .where(eq(processingStages.id, stage.id))
        .limit(1);
      if (stageRowsNow[0]?.cancelRequestedAt) {
        stopHeartbeat();
        await finishAttempt('failed', 'stage_cancelled', 'Processing was cancelled.');
        await db
          .update(processingStages)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
        debugLog('cancelled_midflight');
        return;
      }
      throw error;
    }
    stopHeartbeat();

    debugLog('adapter_returned', { segments: result.segments.length });
    // Idempotent success write, serialized against cancellation: lock the
    // stage row and discard the result entirely if a cancel request landed.
    let discarded = false;
    await db.transaction(async (tx) => {
      const stageNow = await tx
        .select()
        .from(processingStages)
        .where(eq(processingStages.id, stage.id))
        .for('update')
        .limit(1);
      if (
        !stageNow[0] ||
        stageNow[0].status !== 'running' ||
        stageNow[0].cancelRequestedAt !== null
      ) {
        discarded = true;
        return;
      }
      const existing = await tx
        .select({ id: transcripts.id })
        .from(transcripts)
        .where(eq(transcripts.voiceSessionId, stage.voiceSessionId))
        .limit(1);
      let transcriptId: string;
      if (existing[0]) {
        transcriptId = existing[0].id;
        await tx.delete(transcriptSegments).where(eq(transcriptSegments.transcriptId, transcriptId));
        await tx.delete(speakers).where(eq(speakers.voiceSessionId, stage.voiceSessionId));
        await tx
          .update(transcripts)
          .set({
            language: result.language,
            revision: sql`${transcripts.revision} + 1`,
            provider: resolved.meta.provider,
            model: resolved.meta.model,
            updatedAt: new Date(),
          })
          .where(eq(transcripts.id, transcriptId));
      } else {
        transcriptId = newId();
        await tx.insert(transcripts).values({
          id: transcriptId,
          voiceSessionId: stage.voiceSessionId,
          workspaceId: stage.workspaceId,
          language: result.language,
          provider: resolved.meta.provider,
          model: resolved.meta.model,
        });
      }

      const speakerLabels = [...new Set(result.segments.map((s) => s.speakerLabel ?? 'speaker_1'))];
      const speakerIds = new Map<string, string>();
      for (const [index, label] of speakerLabels.entries()) {
        const speakerId = newId();
        speakerIds.set(label, speakerId);
        await tx.insert(speakers).values({
          id: speakerId,
          voiceSessionId: stage.voiceSessionId,
          providerLabel: label,
          sortOrder: index,
        });
      }

      const segmentRows = result.segments.map((segment, index) => ({
        id: newId(),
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

      // First transcription and every retranscription land here: snapshot the
      // result so the previous wording stays readable/restorable.
      await captureVersion(tx, {
        workspaceId: stage.workspaceId,
        voiceSessionId: stage.voiceSessionId,
        kind: 'transcript',
        source: 'transcribed',
        provider: resolved.meta.provider,
        model: resolved.meta.model,
      });

      await tx
        .update(processingStages)
        .set({ status: 'succeeded', updatedAt: new Date() })
        .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
    });
    await finishAttempt('succeeded');
    debugLog('succeeded');
    await reindexSession(db, stage.voiceSessionId, stage.workspaceId);

    // Auto-note: a successful transcription chains into the summary stage.
    const autoNote = (
      await db
        .select({ autoNote: voiceSessions.autoNote })
        .from(voiceSessions)
        .where(eq(voiceSessions.id, stage.voiceSessionId))
        .limit(1)
    )[0]?.autoNote;
    if (autoNote) {
      await enqueueSummaryStage(deps, stage.voiceSessionId, stage.workspaceId);
    }
  } catch (error) {
    stopHeartbeat();
    debugLog('failed', { code: (error as { stageErrorCode?: string }).stageErrorCode });
    const stageError = error as {
      stageErrorCode?: string;
      message?: string;
      detail?: string;
    };
    const errorCode = stageError.stageErrorCode ?? 'internal_error';
    // Summary stays safe: error text we generate, never provider bodies. The
    // detail is our own network code (ECONNRESET, ...).
    const base = stageError.message ?? 'Processing failed.';
    const summary = stageError.detail ? `${base} (${stageError.detail})` : base;
    await finishAttempt('failed', errorCode, summary);

    // A cancellation request that landed while the call ran wins over any
    // retry: the stage must end cancelled, not pending.
    const cancelRows = await db
      .select({ cancelRequestedAt: processingStages.cancelRequestedAt })
      .from(processingStages)
      .where(eq(processingStages.id, stage.id))
      .limit(1);
    if (cancelRows[0]?.cancelRequestedAt) {
      await db
        .update(processingStages)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));
      debugLog('cancelled_midflight');
      return;
    }

    // Retry the primary, or hand the run to the fallback provider. Only a
    // stage that has no next attempt reaches the failure path below.
    const decision = await planTranscriptionRetry(deps, stage, snapshot, errorCode);
    if (decision.retry) {
      const requeued = await db
        .update(processingStages)
        .set({
          status: 'pending',
          failureCount: stage.failureCount + 1,
          providerSnapshot: decision.snapshot,
          lastErrorCode: errorCode,
          lastErrorSummary: summary,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(processingStages.id, stage.id),
            sql`${processingStages.status} = 'running'`,
            sql`${processingStages.cancelRequestedAt} is null`,
          ),
        )
        .returning({ id: processingStages.id });
      if (requeued.length > 0) {
        debugLog('retry_scheduled', {
          provider: decision.snapshot.provider,
          role: decision.snapshot.role ?? 'primary',
          failures: stage.failureCount + 1,
          delayMs: decision.delayMs,
        });
        await deps.processingQueue.add(
          'transcription',
          {
            idempotencyKey: `${stage.id}:retry:${attemptNumber}`,
            stageId: stage.id,
            voiceSessionId: stage.voiceSessionId,
            stage: 'transcription',
          } satisfies ProcessingJobData,
          { delay: decision.delayMs, removeOnComplete: 100, removeOnFail: 100 },
        );
        return;
      }
    }
    await db
      .update(processingStages)
      .set({
        status: 'failed',
        lastErrorCode: errorCode,
        lastErrorSummary: summary,
        updatedAt: new Date(),
      })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} = 'running'`));

    await createNotification(db, {
      workspaceId: stage.workspaceId,
      voiceSessionId: stage.voiceSessionId,
      kind: 'transcription_failed',
      dedupeKey: `stage_failed:${stage.id}:${attemptNumber}`,
      title: '转录失败',
      summary: `${errorCode}: ${summary}`,
    });
  }
}

type ProviderRetryDecision =
  | { retry: false }
  | { retry: true; snapshot: ProviderSnapshot; delayMs: number };

/**
 * Decides what a failed transcription attempt does next. Retryable failures
 * spend the configured attempts on the primary provider; a permanent provider
 * failure (bad credential, rejected request, inaudible audio) or an exhausted
 * budget hands the run to the configured fallback. Once the fallback itself
 * fails — or no fallback is configured — the stage fails for real.
 */
async function planTranscriptionRetry(
  deps: StageExecutionDeps,
  stage: { workspaceId: string; failureCount: number },
  snapshot: ProviderSnapshot,
  errorCode: string,
): Promise<ProviderRetryDecision> {
  // A missing recording or an internal write error is not a provider problem:
  // another attempt would hit the same wall.
  if (!isProviderFailure(errorCode)) return { retry: false };
  if (snapshot.role === 'fallback') return { retry: false };

  const policy = transcriptionFallbackPolicy();
  const failures = stage.failureCount + 1;
  if (isRetryableProviderError(errorCode) && failures < policy.fallbackAfter) {
    return { retry: true, snapshot, delayMs: policy.retryDelayMs };
  }

  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const fallback = await resolveProviderConfig(deps.db, deps.cipher, stage.workspaceId, 'transcription', 'fallback');
  if (!fallback) return { retry: false };
  return {
    retry: true,
    snapshot: {
      provider: fallback.meta.provider,
      model: fallback.meta.model,
      baseUrl: fallback.meta.baseUrl,
      role: 'fallback',
    },
    delayMs: 0,
  };
}

/**
 * Same retry-then-fallback decision for the summary stage. Provider errors are
 * retried on the primary until the summary budget is spent, then the summary
 * fallback takes over; its failure — or no fallback — ends the stage.
 */
async function planSummaryRetry(
  deps: StageExecutionDeps,
  stage: { workspaceId: string; failureCount: number },
  snapshot: ProviderSnapshot,
  errorCode: string,
): Promise<ProviderRetryDecision> {
  if (!isProviderFailure(errorCode)) return { retry: false };
  if (snapshot.role === 'fallback') return { retry: false };

  const policy = summaryFallbackPolicy();
  const failures = stage.failureCount + 1;
  if (isRetryableProviderError(errorCode) && failures < policy.fallbackAfter) {
    return { retry: true, snapshot, delayMs: policy.retryDelayMs };
  }

  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const fallback = await resolveProviderConfig(deps.db, deps.cipher, stage.workspaceId, 'summary', 'fallback');
  if (!fallback) return { retry: false };
  return {
    retry: true,
    snapshot: {
      provider: fallback.meta.provider,
      model: fallback.meta.model,
      baseUrl: fallback.meta.baseUrl,
      role: 'fallback',
    },
    delayMs: 0,
  };
}
class ProviderStageFailure extends Error {
  constructor(readonly stageErrorCode: string, message: string) {
    super(message);
  }
}

function defaultBaseUrl(provider: string): string {
  if (provider === 'openai') return 'https://api.openai.com/v1';
  if (provider === 'assemblyai') return 'https://api.assemblyai.com';
  return '';
}

/** Loads stage summaries used for derived session status. */
export async function loadStageStatuses(
  db: Db,
  voiceSessionId: string,
): Promise<{
  transcription: { status: StageStatus } | null;
  summary: { status: StageStatus } | null;
  hasTranscript: boolean;
}> {
  const rows = await db
    .select({ stage: processingStages.stage, purpose: processingStages.purpose, status: processingStages.status })
    .from(processingStages)
    .where(eq(processingStages.voiceSessionId, voiceSessionId));
  const pick = (kind: StageKind) => {
    const row = rows.find((candidate) => candidate.stage === kind && (kind !== 'summary' || candidate.purpose === 'current'));
    return row ? { status: row.status as StageStatus } : null;
  };
  const transcript = await db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  return {
    transcription: pick('transcription'),
    summary: pick('summary'),
    hasTranscript: transcript.length > 0,
  };
}

/**
 * Recovery sweep: attempts whose lease expired without completion are failed,
 * their stages return to pending, and a fresh queue hint is emitted. The
 * original attempt finishing late cannot overwrite the retry (CAS guards).
 */
export async function recoverStalledAttempts(
  deps: StageExecutionDeps & { processingQueue: AppDeps['processingQueue'] },
  now: Date = new Date(),
): Promise<number> {
  const { db } = deps;
  const stalled = await db
    .select({
      id: processingAttempts.id,
      stageId: processingAttempts.stageId,
      attemptNumber: processingAttempts.attemptNumber,
    })
    .from(processingAttempts)
    .where(and(eq(processingAttempts.status, 'running'), lt(processingAttempts.leaseExpiresAt, now)))
    .limit(50);

  let recovered = 0;
  for (const attempt of stalled) {
    const marked = await db
      .update(processingAttempts)
      .set({
        status: 'failed',
        errorCode: 'lease_expired',
        errorSummary: 'The worker stopped responding; the stage was recovered.',
        finishedAt: now,
      })
      .where(and(eq(processingAttempts.id, attempt.id), eq(processingAttempts.status, 'running')))
      .returning({ id: processingAttempts.id });
    if (marked.length === 0) continue;

    const backToPending = await db
      .update(processingStages)
      .set({
        status: 'pending',
        attemptsCount: sql`greatest(${processingStages.attemptsCount}, ${attempt.attemptNumber})`,
        updatedAt: now,
      })
      .where(and(eq(processingStages.id, attempt.stageId), sql`${processingStages.status} = 'running'`))
      .returning({ id: processingStages.id });
    if (backToPending.length > 0) {
      recovered += 1;
      const stageRow = (
        await db
          .select({ voiceSessionId: processingStages.voiceSessionId, stage: processingStages.stage })
          .from(processingStages)
          .where(eq(processingStages.id, attempt.stageId))
          .limit(1)
      )[0];
      if (stageRow) {
        // Requeue the work the stage actually holds: sending a stalled summary
        // back as a transcription ran the wrong job for that stage row.
        await deps.processingQueue.add(
          stageRow.stage,
          {
            idempotencyKey: `${attempt.stageId}:${attempt.attemptNumber + 1}`,
            stageId: attempt.stageId,
            voiceSessionId: stageRow.voiceSessionId,
            stage: stageRow.stage,
          },
          { removeOnComplete: 100, removeOnFail: 100 },
        );
      }
    }
  }
  return recovered;
}

/** A pending/running stage with no live attempt for this long is dead state:
 * its queue hint is gone (Redis reset, a failed enqueue) or a cancel left it
 * pending, so nothing will ever pick it up. */
const ORPHANED_STAGE_MS = 15 * 60 * 1000;

/**
 * Fails stages nobody is working on anymore, so a session stops claiming to be
 * generating and the user can retry. Safe to run repeatedly next to
 * recoverStalledAttempts, which handles the attempts themselves.
 */
export async function recoverOrphanedStages(db: Db, now: Date = new Date()): Promise<number> {
  const candidates = await db
    .select({
      id: processingStages.id,
      status: processingStages.status,
      updatedAt: processingStages.updatedAt,
    })
    .from(processingStages)
    .where(
      and(
        sql`${processingStages.status} in ('pending', 'running')`,
        lt(processingStages.updatedAt, new Date(now.getTime() - ORPHANED_STAGE_MS)),
      ),
    )
    .limit(50);

  let recovered = 0;
  for (const stage of candidates) {
    if (await isStageInFlight(db, stage, now)) continue;
    const failed = await db
      .update(processingStages)
      .set({
        status: 'failed',
        lastErrorCode: 'stage_stalled',
        lastErrorSummary: 'Nothing was processing this stage anymore; retry to continue.',
        updatedAt: now,
      })
      .where(and(eq(processingStages.id, stage.id), sql`${processingStages.status} in ('pending', 'running')`))
      .returning({ id: processingStages.id });
    if (failed.length > 0) recovered += 1;
  }
  return recovered;
}

export interface StageControlResult {
  stage: 'transcription' | 'summary';
  status: StageStatus;
  provider: string | null;
  model: string | null;
  cancelRequested?: boolean;
}

/** Manual retry: only failed stages can retry; the fresh effective provider
 * configuration is snapshotted so config changes apply to the new attempt. */
export async function retryStage(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
  stage: StageKind,
): Promise<StageControlResult> {
  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const resolved = await resolveProviderConfig(deps.db, deps.cipher, workspaceId, stage);
  if (!resolved) {
    throw new AppError(
      ErrorCode.ProviderNotConfigured,
      stage === 'summary' ? 'No summary provider is configured.' : 'No transcription provider is configured.',
    );
  }
  const snapshot: ProviderSnapshot = {
    provider: resolved.meta.provider,
    model: resolved.meta.model,
    baseUrl: resolved.meta.baseUrl,
    role: 'primary',
  };

  const updated = await deps.db
    .update(processingStages)
    .set({
      status: 'pending',
      providerSnapshot: snapshot,
      cancelRequestedAt: null,
      lastErrorCode: null,
      lastErrorSummary: null,
      // A manual retry starts a fresh run: the retry budget is available again.
      failureCount: 0,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.workspaceId, workspaceId),
        eq(processingStages.stage, stage),
        stage === 'summary' ? eq(processingStages.purpose, 'current') : undefined,
        sql`${processingStages.status} = 'failed'`,
      ),
    )
    .returning({ id: processingStages.id, providerSnapshot: processingStages.providerSnapshot });
  if (updated.length === 0) {
    throw new AppError(ErrorCode.Conflict, 'Only failed stages can be retried.');
  }
  await deps.processingQueue.add(
    stage,
    { idempotencyKey: `${updated[0]!.id}:retry`, stageId: updated[0]!.id, voiceSessionId, stage },
    { removeOnComplete: 100, removeOnFail: 100 },
  );
  return { stage, status: 'pending', provider: snapshot.provider, model: snapshot.model };
}


export async function retranscribeStage(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
  settings: { transcriptLanguage: TranscriptLanguage; speakerMode: SpeakerMode; expectedSpeakers: number | null },
): Promise<StageControlResult> {
  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const resolved = await resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'transcription');
  if (!resolved) {
    throw new AppError(ErrorCode.ProviderNotConfigured, 'No transcription provider is configured.');
  }
  const snapshot: ProviderSnapshot = {
    provider: resolved.meta.provider,
    model: resolved.meta.model,
    baseUrl: resolved.meta.baseUrl,
    role: 'primary',
  };
  const transcriptRows = await deps.db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  if (!transcriptRows[0]) {
    throw new AppError(ErrorCode.Conflict, 'A transcript is required before it can be retranscribed.');
  }

  const updated = await deps.db.transaction(async (tx) => {
    const stages = await tx
      .select({ id: processingStages.id, status: processingStages.status })
      .from(processingStages)
      .where(
        and(
          eq(processingStages.voiceSessionId, voiceSessionId),
          eq(processingStages.workspaceId, workspaceId),
          eq(processingStages.stage, 'transcription'),
        ),
      )
      .for('update')
      .limit(1);
    const stage = stages[0];
    if (!stage) throw new AppError(ErrorCode.NotFound, 'Transcription stage not found.');
    if (stage.status === 'pending' || stage.status === 'running') {
      throw new AppError(ErrorCode.Conflict, 'Transcription is already in progress.');
    }

    const summaries = await tx
      .select({ status: processingStages.status })
      .from(processingStages)
      .where(
        and(
          eq(processingStages.voiceSessionId, voiceSessionId),
          eq(processingStages.workspaceId, workspaceId),
          eq(processingStages.stage, 'summary'),
          eq(processingStages.purpose, 'current'),
        ),
      )
      .for('update')
      .limit(1);
    if (summaries[0]?.status === 'pending' || summaries[0]?.status === 'running') {
      throw new AppError(ErrorCode.Conflict, 'Wait for note generation to finish before retranscribing.');
    }

    await tx
      .update(voiceSessions)
      .set(settings)
      .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)));
    const changed = await tx
      .update(processingStages)
      .set({
        status: 'pending',
        providerSnapshot: snapshot,
        cancelRequestedAt: null,
        lastErrorCode: null,
        lastErrorSummary: null,
        // Retranscription is a fresh run: the retry/fallback budget resets.
        failureCount: 0,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(processingStages.id, stage.id),
          sql`${processingStages.status} in ('succeeded', 'failed', 'cancelled')`,
        ),
      )
      .returning({ id: processingStages.id });
    if (!changed[0]) throw new AppError(ErrorCode.Conflict, 'Transcription state changed. Please try again.');
    return changed[0];
  });

  const runId = newId();
  await deps.processingQueue.add(
    'transcription',
    {
      idempotencyKey: `${updated.id}:retranscribe:${runId}`,
      stageId: updated.id,
      voiceSessionId,
      stage: 'transcription',
    } satisfies ProcessingJobData,
    { jobId: `${updated.id}:retranscribe:${runId}`, removeOnComplete: 100, removeOnFail: 100 },
  );
  return { stage: 'transcription', status: 'pending', provider: snapshot.provider, model: snapshot.model };
}

/** Cooperative cancellation. Pending stages cancel immediately; running ones
 * are flagged and the executor aborts at the next heartbeat check. */
export async function cancelStage(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
  stage: StageKind,
): Promise<StageControlResult> {
  const now = new Date();
  const cancelled = await deps.db
    .update(processingStages)
    .set({ status: 'cancelled', updatedAt: now })
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.workspaceId, workspaceId),
        eq(processingStages.stage, stage),
        sql`${processingStages.status} = 'pending'`,
      ),
    )
    .returning({
      id: processingStages.id,
      providerSnapshot: processingStages.providerSnapshot,
    });

  if (cancelled.length > 0) {
    const snapshot = cancelled[0]!.providerSnapshot as ProviderSnapshot;
    return { stage, status: 'cancelled', provider: snapshot.provider ?? null, model: snapshot.model ?? null };
  }

  const flagged = await deps.db
    .update(processingStages)
    .set({ cancelRequestedAt: now, updatedAt: now })
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.workspaceId, workspaceId),
        eq(processingStages.stage, stage),
        sql`${processingStages.status} = 'running'`,
        sql`${processingStages.cancelRequestedAt} is null`,
      ),
    )
    .returning({
      id: processingStages.id,
      providerSnapshot: processingStages.providerSnapshot,
      cancelRequestedAt: processingStages.cancelRequestedAt,
    });

  if (flagged.length > 0) {
    const snapshot = flagged[0]!.providerSnapshot as ProviderSnapshot;
    return {
      stage,
      status: 'running',
      provider: snapshot.provider ?? null,
      model: snapshot.model ?? null,
      cancelRequested: true,
    };
  }

  const rows = await deps.db
    .select({ status: processingStages.status, providerSnapshot: processingStages.providerSnapshot })
    .from(processingStages)
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.workspaceId, workspaceId),
        eq(processingStages.stage, stage),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new AppError(ErrorCode.NotFound, 'Stage not found.');
  const snapshot = rows[0].providerSnapshot as ProviderSnapshot;
  return { stage, status: rows[0].status as StageStatus, provider: snapshot.provider ?? null, model: snapshot.model ?? null };
}


/** Creates (once) the summary stage and enqueues it. Refuses when a note
 * already exists — regeneration goes through the preview flow (ticket 12). */

/** Upserts the session's mind map (one row; regeneration bumps the revision). */
async function upsertMindMap(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  input: {
    voiceSessionId: string;
    workspaceId: string;
    root: MindMapNode;
    generatedFromTranscriptRevision: number;
    provider: string;
    model: string;
  },
): Promise<void> {
  await tx
    .insert(mindMaps)
    .values({
      id: newId(),
      voiceSessionId: input.voiceSessionId,
      workspaceId: input.workspaceId,
      root: input.root,
      generatedFromTranscriptRevision: input.generatedFromTranscriptRevision,
      provider: input.provider,
      model: input.model,
    })
    .onConflictDoUpdate({
      target: mindMaps.voiceSessionId,
      set: {
        root: input.root,
        revision: sql`${mindMaps.revision} + 1`,
        generatedFromTranscriptRevision: input.generatedFromTranscriptRevision,
        provider: input.provider,
        model: input.model,
        updatedAt: new Date(),
      },
    });
  // Every mind map write — stage, preview refresh, manual regeneration — leaves
  // a snapshot behind; the reading pane reads these as its version history.
  await captureVersion(tx, {
    workspaceId: input.workspaceId,
    voiceSessionId: input.voiceSessionId,
    kind: 'mindmap',
    source: 'generated',
    provider: input.provider,
    model: input.model,
  });
}

/** Upserts the session's summary-card poster (one row; regeneration bumps the
 * revision). Same lifecycle as the mind map: written by the summary stage and
 * by manual regeneration, versioned on every write. */
async function upsertImageSummary(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  input: {
    voiceSessionId: string;
    workspaceId: string;
    poster: ImageSummaryDraft;
    generatedFromTranscriptRevision: number;
    provider: string;
    model: string;
  },
): Promise<void> {
  await tx
    .insert(imageSummaries)
    .values({
      id: newId(),
      voiceSessionId: input.voiceSessionId,
      workspaceId: input.workspaceId,
      poster: input.poster,
      generatedFromTranscriptRevision: input.generatedFromTranscriptRevision,
      provider: input.provider,
      model: input.model,
    })
    .onConflictDoUpdate({
      target: imageSummaries.voiceSessionId,
      set: {
        poster: input.poster,
        revision: sql`${imageSummaries.revision} + 1`,
        generatedFromTranscriptRevision: input.generatedFromTranscriptRevision,
        provider: input.provider,
        model: input.model,
        updatedAt: new Date(),
      },
    });
  await captureVersion(tx, {
    workspaceId: input.workspaceId,
    voiceSessionId: input.voiceSessionId,
    kind: 'imgsummary',
    source: 'generated',
    provider: input.provider,
    model: input.model,
  });
}

/**
 * Whether a stage is genuinely in flight. A stage only deserves to block manual
 * actions while an attempt holds a live lease, or while it was queued so
 * recently that the worker may still pick it up. A stage whose queue hint was
 * lost (Redis reset, failed enqueue) or one left `pending` after a cancel must
 * not lock the session forever.
 */
async function isStageInFlight(
  db: Db,
  stage: { id: string; status: StageStatus; updatedAt: Date },
  now: Date = new Date(),
): Promise<boolean> {
  if (stage.status !== 'pending' && stage.status !== 'running') return false;
  const live = await db
    .select({ id: processingAttempts.id })
    .from(processingAttempts)
    .where(
      and(
        eq(processingAttempts.stageId, stage.id),
        eq(processingAttempts.status, 'running'),
        gt(processingAttempts.leaseExpiresAt, now),
      ),
    )
    .limit(1);
  if (live[0]) return true;
  // A queued stage gets one lease of grace before it counts as lost.
  return stage.status === 'pending' && now.getTime() - stage.updatedAt.getTime() < LEASE_MS;
}

/**
 * Whether a preview still has a chance to produce a candidate. A row left at
 * 'generating' by a stage that failed, was cancelled or vanished can never move
 * on its own, and `pruneNotePreviews` only expires rows an hour old — meanwhile
 * the panel says "generating" and the retry is refused as preview_active.
 */
export async function previewStageIsLive(db: Db, stageId: string | null): Promise<boolean> {
  if (!stageId) return false;
  const rows = await db
    .select({ status: processingStages.status })
    .from(processingStages)
    .where(eq(processingStages.id, stageId))
    .limit(1);
  const status = rows[0]?.status;
  // Deliberately a plain status test: a claim flips the stage to 'running'
  // before its attempt row exists, so a lease read here would call a live claim
  // dead and expire the preview under the worker. A stage nothing is working on
  // is made terminal by the stall sweep (≤15 min), which is what this reads.
  return status === 'pending' || status === 'running';
}

/** Closes the 'generating' preview owned by a stage that stopped short. */
export async function closeGeneratingPreview(
  db: Db,
  stageId: string,
  now: Date = new Date(),
): Promise<number> {
  const closed = await db
    .update(notePreviews)
    .set({ status: 'expired', processedAt: now })
    .where(and(eq(notePreviews.stageId, stageId), eq(notePreviews.status, 'generating')))
    .returning({ id: notePreviews.id });
  return closed.length;
}

/**
 * Shared preflight for manual generation endpoints (mind map, summary card):
 * refuses while a summary stage is in flight, and loads the transcript plus
 * the labelled text the summarizer expects. Throws Conflict with a stable
 * `reason` the routes surface.
 */
async function loadManualSummaryInputs(
  deps: AppDeps,
  voiceSessionId: string,
): Promise<{
  voiceSessionId: string;
  transcriptRevision: number;
  segments: Array<{ text: string; startMs: number; speakerLabel: string | null; speakerName: string | null }>;
  transcriptText: string;
  noteLanguage: string | null;
}> {
  // Only the note-generating stage blocks: a preview has its own purpose, and a
  // stage whose job was lost is not work in progress.
  const active = await deps.db
    .select({
      id: processingStages.id,
      status: processingStages.status,
      updatedAt: processingStages.updatedAt,
    })
    .from(processingStages)
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.stage, 'summary'),
        eq(processingStages.purpose, 'current'),
        sql`${processingStages.status} in ('pending', 'running')`,
      ),
    )
    .limit(1);
  if (active[0] && (await isStageInFlight(deps.db, active[0]))) {
    throw new AppError(ErrorCode.Conflict, 'Wait for note generation to finish first.', {
      reason: 'stage_active',
    });
  }

  const transcriptRows = await deps.db
    .select({ id: transcripts.id, revision: transcripts.revision })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  const transcript = transcriptRows[0];
  if (!transcript) {
    throw new AppError(ErrorCode.Conflict, 'A transcript is required first.', { reason: 'no_transcript' });
  }

  const segments = await deps.db
    .select({
      text: transcriptSegments.text,
      startMs: transcriptSegments.startMs,
      speakerLabel: speakers.providerLabel,
      speakerName: speakers.displayName,
    })
    .from(transcriptSegments)
    .leftJoin(speakers, eq(speakers.id, transcriptSegments.speakerId))
    .where(eq(transcriptSegments.transcriptId, transcript.id))
    .orderBy(transcriptSegments.seq);
  const transcriptText = segments
    .map((segment) => `[${segment.speakerName ?? segment.speakerLabel ?? 'speaker'}] ${segment.text}`)
    .join('\n');
  const sessionRows = await deps.db
    .select({ noteLanguage: voiceSessions.noteLanguage })
    .from(voiceSessions)
    .where(eq(voiceSessions.id, voiceSessionId))
    .limit(1);
  return {
    voiceSessionId,
    transcriptRevision: transcript.revision,
    segments,
    transcriptText,
    noteLanguage: sessionRows[0]?.noteLanguage ?? null,
  };
}

/** Resolves the workspace's summary provider for manual generation. */
async function resolveManualSummaryAdapter(
  deps: AppDeps,
  workspaceId: string,
  role: ProviderRole = 'primary',
) {
  const { resolveProviderConfig } = await import('../providers/provider.service.js');
  const resolved = await resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'summary', role);
  if (!resolved) return null;
  const adapter = getSummaryAdapter(resolved.meta.provider);
  if (!adapter) {
    if (role === 'fallback') return null;
    throw new AppError(ErrorCode.Conflict, 'Provider has no summary adapter.', { reason: 'no_adapter' });
  }
  return { adapter, resolved };
}

/** Runs the summary adapter for a manual generation endpoint, retrying the
 * primary and handing over to the summary fallback within the same budget. */
async function summarizeManually(
  deps: AppDeps,
  workspaceId: string,
  inputs: Awaited<ReturnType<typeof loadManualSummaryInputs>>,
) {
  const workspaceTerms = await loadWorkspaceTerms(deps.db, workspaceId);
  // Manual regeneration replaces the stored card, so the same "never repeat
  // the previous layout" rule applies here as on the summary stage.
  const previousPosterRows = await deps.db
    .select({ poster: imageSummaries.poster })
    .from(imageSummaries)
    .where(eq(imageSummaries.voiceSessionId, inputs.voiceSessionId))
    .limit(1);
  const previousPoster = (previousPosterRows[0]?.poster ?? null) as ImageSummaryDraft | null;
  const policy = summaryFallbackPolicy();
  let role: ProviderRole = 'primary';
  let failures = 0;
  for (;;) {
    const target = await resolveManualSummaryAdapter(deps, workspaceId, role);
    if (!target) {
      if (role === 'primary') {
        throw new AppError(ErrorCode.ProviderNotConfigured, 'No summary provider is configured.');
      }
      throw new AppError(ErrorCode.ProviderError, 'The summary fallback provider is unavailable.');
    }
    const { adapter, resolved } = target;
    try {
      const draft = await adapter.summarize({
        transcriptText: inputs.transcriptText,
        noteLanguage: inputs.noteLanguage,
        ...(workspaceTerms ? { workspaceTerms } : {}),
        ...(previousPoster ? { previousPoster } : {}),
        model: resolved.meta.model,
        baseUrl: resolved.meta.baseUrl ?? defaultBaseUrl(resolved.meta.provider),
        credential: resolved.credential ?? '',
        timeoutMs: providerTimeouts().summaryMs,
      });
      return { draft, provider: resolved.meta.provider, model: resolved.meta.model };
    } catch (error) {
      if (error instanceof ProviderStageError && isProviderFailure(error.stageErrorCode) && role === 'primary') {
        const nextFailures = failures + 1;
        if (isRetryableProviderError(error.stageErrorCode) && nextFailures < policy.fallbackAfter) {
          failures = nextFailures;
          await new Promise((resolve) => setTimeout(resolve, policy.retryDelayMs));
          continue;
        }
        if (await resolveManualSummaryAdapter(deps, workspaceId, 'fallback')) {
          failures = nextFailures;
          role = 'fallback';
          continue;
        }
      }
      // The stage path stores the adapter's stage code; a manual generation has to
      // answer with it too, or a provider hiccup reaches the client as a bare 500.
      if (error instanceof ProviderStageError) {
        // Back-pressure keeps its own status: a 429 the client can retry, not a
        // 502 that reads like a broken deployment.
        const code =
          error.stageErrorCode === 'provider_rate_limited'
            ? ErrorCode.ProviderRateLimited
            : ErrorCode.ProviderError;
        throw new AppError(code, error.message, {
          reason: error.stageErrorCode,
          ...(error.detail ? { detail: error.detail } : {}),
        });
      }
      throw error;
    }
  }
}

/**
 * Manual mind-map generation: summarise the current transcript into an
 * outline only (no note is created or touched).
 */
export async function generateMindMapManually(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
): Promise<void> {
  const inputs = await loadManualSummaryInputs(deps, voiceSessionId);
  const { draft, provider, model } = await summarizeManually(deps, workspaceId, inputs);
  if (!draft.mindMap) {
    throw new AppError(ErrorCode.Conflict, 'The provider did not return a mind map outline.', {
      reason: 'no_outline',
    });
  }

  await deps.db.transaction(async (tx) => {
    await upsertMindMap(tx, {
      voiceSessionId,
      workspaceId,
      root: attachMindMapTimestamps(draft.mindMap!.root, inputs.segments),
      generatedFromTranscriptRevision: inputs.transcriptRevision,
      provider,
      model,
    });
  });
}

/**
 * Manual summary-card generation: same preflight and summarizer call as the
 * mind map, but stores the poster content. No note is created or touched.
 */
export async function generateImageSummaryManually(
  deps: AppDeps,
  voiceSessionId: string,
  workspaceId: string,
): Promise<void> {
  const inputs = await loadManualSummaryInputs(deps, voiceSessionId);
  const { draft, provider, model } = await summarizeManually(deps, workspaceId, inputs);
  if (!draft.imageSummary) {
    throw new AppError(ErrorCode.Conflict, 'The provider did not return a summary card.', {
      reason: 'no_poster',
    });
  }

  await deps.db.transaction(async (tx) => {
    await upsertImageSummary(tx, {
      voiceSessionId,
      workspaceId,
      poster: draft.imageSummary!,
      generatedFromTranscriptRevision: inputs.transcriptRevision,
      provider,
      model,
    });
  });
}

export async function enqueueSummaryStage(
  deps: StageExecutionDeps & { processingQueue: AppDeps['processingQueue'] },
  voiceSessionId: string,
  workspaceId: string,
): Promise<{ stageId: string } | { conflict: 'note_exists' | 'no_transcript' | 'stage_active' | 'no_provider' }> {
  const existing = await deps.db
    .select({
      id: processingStages.id,
      status: processingStages.status,
      updatedAt: processingStages.updatedAt,
    })
    .from(processingStages)
    .where(
      and(
        eq(processingStages.voiceSessionId, voiceSessionId),
        eq(processingStages.stage, 'summary'),
        eq(processingStages.purpose, 'current'),
      ),
    )
    .limit(1);
  if (existing[0] && (await isStageInFlight(deps.db, existing[0]))) {
    return { conflict: 'stage_active' };
  }

  const noteRows = await deps.db
    .select({ id: notes.id })
    .from(notes)
    .where(eq(notes.voiceSessionId, voiceSessionId))
    .limit(1);
  if (noteRows.length > 0) {
    return { conflict: 'note_exists' };
  }
  const transcriptRows = await deps.db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  if (transcriptRows.length === 0) {
    return { conflict: 'no_transcript' };
  }

  const resolved = await (async () => {
    const { resolveProviderConfig } = await import('../providers/provider.service.js');
    return resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'summary');
  })();
  if (!resolved) {
    // No summary provider: auto-note quietly skips; the manual entry point
    // surfaces a visible conflict through the generate endpoint instead.
    return { conflict: 'no_provider' as const };
  }
  const snapshot: ProviderSnapshot = {
    provider: resolved.meta.provider,
    model: resolved.meta.model,
    baseUrl: resolved.meta.baseUrl,
    role: 'primary',
  };

  let stageId: string;
  if (existing[0]) {
    stageId = existing[0].id;
    await deps.db
      .update(processingStages)
      // A cancelled stage keeps cancel_requested_at set, and the worker refuses
      // to claim such a stage: regenerating must clear it or the row would sit
      // pending forever.
      .set({
        status: 'pending',
        providerSnapshot: snapshot,
        cancelRequestedAt: null,
        lastErrorCode: null,
        lastErrorSummary: null,
        failureCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(processingStages.id, stageId));
  } else {
    stageId = newId();
    await deps.db.insert(processingStages).values({
      id: stageId,
      voiceSessionId,
      workspaceId,
      stage: 'summary',
      status: 'pending',
      providerSnapshot: snapshot,
    });
  }
  await deps.processingQueue.add(
    'summary',
    { idempotencyKey: `${stageId}`, stageId, voiceSessionId, stage: 'summary' },
    { removeOnComplete: 100, removeOnFail: 100 },
  );
  return { stageId };
}

/**
 * Preview cleanup: processed previews older than 24h are deleted; stale
 * 'generating' rows whose stage finished (or died) are marked expired. Safe to
 * run repeatedly.
 */
export async function pruneNotePreviews(
  db: Db,
  now: Date = new Date(),
): Promise<number> {
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const processed = await db
    .delete(notePreviews)
    .where(
      and(
        sql`${notePreviews.status} in ('accepted','rejected','expired')`,
        lt(notePreviews.processedAt, dayAgo),
      ),
    )
    .returning({ id: notePreviews.id });

  const staleGenerating = await db
    .select({ id: notePreviews.id, stageId: notePreviews.stageId })
    .from(notePreviews)
    .where(
      and(
        eq(notePreviews.status, 'generating'),
        lt(notePreviews.createdAt, new Date(now.getTime() - 60 * 60 * 1000)),
      ),
    )
    .limit(100);
  let expiredCount = 0;
  for (const preview of staleGenerating) {
    // Only expire when the backing stage is gone or no longer running.
    let stillRunning = false;
    if (preview.stageId) {
      const stageRows = await db
        .select({ status: processingStages.status })
        .from(processingStages)
        .where(eq(processingStages.id, preview.stageId))
        .limit(1);
      stillRunning = stageRows[0]?.status === 'pending' || stageRows[0]?.status === 'running';
    }
    if (!stillRunning) {
      await db
        .update(notePreviews)
        .set({ status: 'expired', processedAt: now })
        .where(and(eq(notePreviews.id, preview.id), eq(notePreviews.status, 'generating')));
      expiredCount += 1;
    }
  }
  return processed.length + expiredCount;
}
