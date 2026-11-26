import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MultipartFile, MultipartValue } from '@fastify/multipart';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  AppError,
  ErrorCode,
  deriveSessionStatusV2,
  detectMediaFormat,
  newId,
  newMediaKey,
  UploadOptionsSchema,
  type MediaFormat,
  type UploadOptions,
} from '@voicenotes/domain';
import {
  imageSummaries,
  mindMaps,
  notes,
  processingStages,
  processingAttempts,
  recordings,
  speakers,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { MEDIA_FORMAT_SPECS } from '@voicenotes/domain';
import { assertProbeAllowed, probeMedia } from '../../lib/media/probe.js';
import { clientKeyOf } from '../instance/instance.routes.js';
import { resolveProviderConfig } from '../providers/provider.service.js';
import { enqueueTranscriptionStage, loadStageStatuses } from '../processing/processing.service.js';
import { reindexSession } from '../discovery/discovery.routes.js';
import { recordAudit } from '../../lib/audit.js';
import type { AppDeps } from '../../app-deps.js';

const HEAD_BYTES = 64;
const CHUNK_SIZE = 1024 * 1024;

const UpdateSessionTitleSchema = z.object({ title: z.string().trim().min(1).max(180) });

export interface CompletedUpload {
  voiceSessionId: string;
  recordingId: string;
  title: string;
  durationMs: number;
  sizeBytes: number;
}

/**
 * Streams an uploaded file into the MediaStore while hashing, then validates
 * with real container probing and — only after every check passes — atomically
 * creates the workspace-scoped Voice Session and its single Recording.
 */
export async function processMultipartUpload(
  deps: AppDeps,
  request: {
    workspaceId: string;
    userId: string;
    file: MultipartFile;
    optionsField: MultipartValue<string> | undefined;
  },
): Promise<CompletedUpload> {
  const { file, optionsField } = request;
  const options: UploadOptions = parseBody(optionsField ? safeJson(optionsField.value) : {}, UploadOptionsSchema);

  const originalFilename = basename(file.filename || 'recording').slice(0, 180);
  const title = originalFilename.replace(/\.[a-z0-9]+$/i, '').slice(0, 180) || originalFilename || 'Recording';

  const key = newMediaKey();
  const hash = createHash('sha256');
  let size = 0;
  let head: Buffer = Buffer.alloc(0);
  try {
    let offset = 0;
    let remainder = Buffer.alloc(0);
    for await (const chunk of withTooLargeMapping(file.file)) {
      const buffer = chunk as Buffer;
      hash.update(buffer);
      size += buffer.length;
      if (head.length < HEAD_BYTES) {
        head = Buffer.concat([head, buffer]).subarray(0, HEAD_BYTES);
      }
      let pending = Buffer.concat([remainder, buffer]);
      while (pending.length >= CHUNK_SIZE) {
        const part = pending.subarray(0, CHUNK_SIZE);
        await deps.mediaStore.appendPart(key, part, offset);
        offset += part.length;
        pending = pending.subarray(CHUNK_SIZE);
      }
      remainder = pending;
    }
    if (remainder.length > 0) {
      await deps.mediaStore.appendPart(key, remainder, offset);
      offset += remainder.length;
    }

    // The multipart plugin signals oversized parts by truncating the stream.
    const truncated = (file.file as { truncated?: boolean }).truncated === true;
    if (truncated || size > deps.env.VN_MAX_UPLOAD_BYTES) {
      throw new AppError(ErrorCode.MediaTooLarge, 'The file is larger than the upload limit.');
    }

    // Container sniffing from real bytes: extension and client MIME are ignored.
    const detected = detectMediaFormat(head);
    if (!detected) {
      throw new AppError(ErrorCode.MediaUnsupported, 'This media format is not supported.');
    }
    const spec = MEDIA_FORMAT_SPECS.find((candidate) => candidate.format === detected)!;

    const stat = await deps.mediaStore.finalize(key);
    const probe = await probeMedia(deps.mediaStore.localPath(key));
    assertProbeAllowed(probe, {
      allowedProbeNames: spec.probeNames,
      maxDurationMs: deps.env.VN_MAX_MEDIA_DURATION_MS,
    });

    const result = await createVoiceSessionWithRecording(deps.db, {
      workspaceId: request.workspaceId,
      userId: request.userId,
      title,
      originalFilename,
      mediaFormat: detected as MediaFormat,
      storageKey: key,
      sizeBytes: stat.size,
      durationMs: probe.durationMs,
      checksum: hash.digest('hex'),
      probe: {
        formatName: probe.formatName,
        hasAudio: probe.hasAudio,
        hasVideo: probe.hasVideo,
        audioCodec: probe.audioCodec,
        videoCodec: probe.videoCodec,
      },
      options,
    });
    return result;
  } catch (error) {
    await deps.mediaStore.delete(key);
    throw error;
  }
}

/**
 * The multipart plugin aborts oversized streams with a Fastify-specific error;
 * surface it as the stable media_too_large code.
 */
async function* withTooLargeMapping(source: AsyncIterable<unknown>): AsyncGenerator<Buffer> {
  try {
    for await (const chunk of source) {
      yield chunk as Buffer;
    }
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    const message = (error as Error).message ?? '';
    if (
      code === 'FST_PART_FILE_TOO_LARGE' ||
      /file too large|request file too large/i.test(message)
    ) {
      throw new AppError(ErrorCode.MediaTooLarge, 'The file is larger than the upload limit.');
    }
    throw error;
  }
}

function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

type DbLike = Pick<Db, 'insert' | 'transaction'>;

export async function createVoiceSessionWithRecording(
  db: DbLike,
  input: {
    workspaceId: string;
    userId: string;
    title: string;
    originalFilename: string;
    mediaFormat: MediaFormat;
    storageKey: string;
    sizeBytes: number;
    durationMs: number;
    checksum: string;
    probe: Record<string, unknown>;
    options: UploadOptions;
  },
): Promise<CompletedUpload> {
  return db.transaction(async (tx: DbLike) => {
    const sessionId = newId();
    const recordingId = newId();
    const now = new Date();
    await tx.insert(voiceSessions).values({
      id: sessionId,
      workspaceId: input.workspaceId,
      createdBy: input.userId,
      title: input.title,
      transcriptLanguage: input.options.transcriptLanguage,
      speakerMode: input.options.speakerMode,
      expectedSpeakers: input.options.expectedSpeakers,
      noteLanguage: input.options.noteLanguage,
      autoNote: input.options.autoNote,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(recordings).values({
      id: recordingId,
      voiceSessionId: sessionId,
      workspaceId: input.workspaceId,
      storageKey: input.storageKey,
      originalFilename: input.originalFilename,
      mediaFormat: input.mediaFormat,
      sizeBytes: input.sizeBytes,
      durationMs: input.durationMs,
      checksumSha256: input.checksum,
      probe: input.probe,
      createdAt: now,
      updatedAt: now,
    });
    return {
      voiceSessionId: sessionId,
      recordingId,
      title: input.title,
      durationMs: input.durationMs,
      sizeBytes: input.sizeBytes,
    };
  });
}

export function registerUploadRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, cipher } = deps;

  app.post('/api/uploads', { preHandler: app.requireAuth }, async (request, reply) => {
    await enforceRateLimit(
      deps.redis,
      RATE_LIMITS.uploadCreate,
      `${request.currentUser!.id}:${clientKeyOf(request)}`,
    );

    // Never create a processing pipeline that is guaranteed to fail.
    const resolved = await resolveProviderConfig(
      db,
      cipher,
      request.workspaceContext!.workspaceId,
      'transcription',
    );
    if (!resolved) {
      throw new AppError(
        ErrorCode.ProviderNotConfigured,
        'No transcription provider is configured yet.',
      );
    }

    const file = await request.file({ limits: { files: 1, fileSize: deps.env.VN_MAX_UPLOAD_BYTES } });
    if (!file) {
      throw new AppError(ErrorCode.ValidationError, 'A media file is required.');
    }
    const optionsField = file.fields['options'] as MultipartValue<string> | undefined;

    const result = await processMultipartUpload(deps, {
      workspaceId: request.workspaceContext!.workspaceId,
      userId: request.currentUser!.id,
      file,
      optionsField,
    });
    await recordAudit(db, {
      workspaceId: request.workspaceContext!.workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'voice_session.create',
      resourceKind: 'voice_session',
      resourceId: result.voiceSessionId,
      summary: result.title,
    });
    // Completion automatically enters the transcription pipeline.
    await enqueueTranscriptionStage(deps, result.voiceSessionId, request.workspaceContext!.workspaceId);
    await reindexSession(db, result.voiceSessionId, request.workspaceContext!.workspaceId);
    return reply.code(201).send(result);
  });
}

export function registerSessionDetailRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  app.get('/api/sessions/:id', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    // A non-uuid id would otherwise surface as a 500 from the database layer.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return reply.code(404).send({
        error: { code: ErrorCode.NotFound, message: 'Voice session not found.' },
      });
    }
    const workspaceId = request.workspaceContext!.workspaceId;
    // Every load matches id AND workspace_id (authorization never relies on ID alone).
    const rows = await db
      .select({
        session: voiceSessions,
        recording: recordings,
      })
      .from(voiceSessions)
      .innerJoin(recordings, eq(recordings.voiceSessionId, voiceSessions.id))
      .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId)))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return reply.code(404).send({
        error: { code: ErrorCode.NotFound, message: 'Voice session not found.' },
      });
    }
    const { session, recording } = row;
    const stageStatuses = await loadStageStatuses(db, session.id);
    const stageRows = await db
      .select({
        id: processingStages.id,
        purpose: processingStages.purpose,
        stage: processingStages.stage,
        status: processingStages.status,
        lastErrorCode: processingStages.lastErrorCode,
        lastErrorSummary: processingStages.lastErrorSummary,
        providerSnapshot: processingStages.providerSnapshot,
        attemptsCount: processingStages.attemptsCount,
      })
      .from(processingStages)
      .where(eq(processingStages.voiceSessionId, session.id));

    const timingStages = stageRows.filter(
      (stage) => stage.stage === 'transcription' || (stage.stage === 'summary' && stage.purpose === 'current'),
    );
    const timingStageById = new Map(timingStages.map((stage) => [stage.id, stage]));
    const attemptRows = timingStages.length > 0
      ? await db
          .select({
            stageId: processingAttempts.stageId,
            status: processingAttempts.status,
            startedAt: processingAttempts.startedAt,
            finishedAt: processingAttempts.finishedAt,
          })
          .from(processingAttempts)
          .where(inArray(processingAttempts.stageId, timingStages.map((stage) => stage.id)))
      : [];
    const durationTotals = {
      transcription: { milliseconds: 0, attempts: 0 },
      summary: { milliseconds: 0, attempts: 0 },
    };
    const now = Date.now();
    for (const attempt of attemptRows) {
      const stage = timingStageById.get(attempt.stageId);
      if (!stage) continue;
      const endTime = attempt.finishedAt?.getTime() ?? (attempt.status === 'running' ? now : attempt.startedAt.getTime());
      const total = durationTotals[stage.stage];
      total.milliseconds += Math.max(0, endTime - attempt.startedAt.getTime());
      total.attempts += 1;
    }
    const processingDurations = {
      transcriptionMs: durationTotals.transcription.attempts > 0 ? durationTotals.transcription.milliseconds : null,
      noteMs: durationTotals.summary.attempts > 0 ? durationTotals.summary.milliseconds : null,
    };
    const mindMapRows = await db
      .select({
        id: mindMaps.id,
        root: mindMaps.root,
        revision: mindMaps.revision,
        generatedFromTranscriptRevision: mindMaps.generatedFromTranscriptRevision,
        provider: mindMaps.provider,
        model: mindMaps.model,
        updatedAt: mindMaps.updatedAt,
      })
      .from(mindMaps)
      .where(eq(mindMaps.voiceSessionId, session.id))
      .limit(1);
    const mindMap = mindMapRows[0] ?? null;

    const imageSummaryRows = await db
      .select({
        id: imageSummaries.id,
        poster: imageSummaries.poster,
        revision: imageSummaries.revision,
        generatedFromTranscriptRevision: imageSummaries.generatedFromTranscriptRevision,
        provider: imageSummaries.provider,
        model: imageSummaries.model,
        updatedAt: imageSummaries.updatedAt,
      })
      .from(imageSummaries)
      .where(eq(imageSummaries.voiceSessionId, session.id))
      .limit(1);
    const imageSummary = imageSummaryRows[0] ?? null;
    const noteRows = await db
      .select({
        id: notes.id,
        title: notes.title,
        blocks: notes.blocks,
        markdown: notes.markdown,
        version: notes.version,
        generatedFromTranscriptRevision: notes.generatedFromTranscriptRevision,
        provider: notes.provider,
        model: notes.model,
      })
      .from(notes)
      .where(eq(notes.voiceSessionId, session.id))
      .limit(1);
    const note = noteRows[0] ?? null;

    const transcriptRows = await db
      .select()
      .from(transcripts)
      .where(eq(transcripts.voiceSessionId, session.id))
      .limit(1);
    const transcriptRow = transcriptRows[0];
    const noteStale =
      note !== null &&
      transcriptRow !== undefined &&
      note.generatedFromTranscriptRevision !== null &&
      note.generatedFromTranscriptRevision < transcriptRow.revision;

    let transcript = null;
    if (transcriptRow) {
      const segments = await db
        .select({
          id: transcriptSegments.id,
          seq: transcriptSegments.seq,
          startMs: transcriptSegments.startMs,
          endMs: transcriptSegments.endMs,
          text: transcriptSegments.text,
          speakerId: transcriptSegments.speakerId,
          speakerLabel: speakers.providerLabel,
          speakerName: speakers.displayName,
        })
        .from(transcriptSegments)
        .leftJoin(speakers, eq(speakers.id, transcriptSegments.speakerId))
        .where(eq(transcriptSegments.transcriptId, transcriptRow.id))
        .orderBy(transcriptSegments.seq);
      transcript = {
        id: transcriptRow.id,
        language: transcriptRow.language,
        revision: transcriptRow.revision,
        provider: transcriptRow.provider,
        model: transcriptRow.model,
        segments: segments.map((segment) => ({
          id: segment.id,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
          speaker: segment.speakerName ?? segment.speakerLabel,
          speakerId: segment.speakerId,
        })),
      };
    }

    return {
      session: {
        id: session.id,
        title: session.title,
        createdAt: session.createdAt.toISOString(),
        transcriptLanguage: session.transcriptLanguage,
        speakerMode: session.speakerMode,
        expectedSpeakers: session.expectedSpeakers,
        noteLanguage: session.noteLanguage,
        autoNote: session.autoNote,
        status: deriveSessionStatusV2(stageStatuses),
      },
      stages: stageRows.map((stage) => ({
        stage: stage.stage,
        purpose: stage.purpose,
        status: stage.status,
        attempts: stage.attemptsCount,
        lastErrorCode: stage.lastErrorCode,
        lastErrorSummary: stage.lastErrorSummary,
        provider:
          (stage.providerSnapshot as { provider?: string; model?: string })?.provider ?? null,
        model: (stage.providerSnapshot as { model?: string })?.model ?? null,
      })),
      processingDurations,
      mindmap: mindMap
        ? {
            root: mindMap.root as { label: string; children?: unknown[] },
            revision: mindMap.revision,
            generatedFromTranscriptRevision: mindMap.generatedFromTranscriptRevision,
            provider: mindMap.provider,
            model: mindMap.model,
            updatedAt: mindMap.updatedAt.toISOString(),
          }
        : null,
      imageSummary: imageSummary
        ? {
            payload: imageSummary.poster as {
              headline: string;
              sections: Array<{ heading: string; items: string[] }>;
            },
            revision: imageSummary.revision,
            generatedFromTranscriptRevision: imageSummary.generatedFromTranscriptRevision,
            provider: imageSummary.provider,
            model: imageSummary.model,
            updatedAt: imageSummary.updatedAt.toISOString(),
          }
        : null,
      staleNote: noteStale,
      note: note
        ? {
            id: note.id,
            title: note.title,
            blocks: note.blocks as Array<{ type: string; text: string; level?: number }>,
            markdown: note.markdown,
            version: note.version,
            generatedFromTranscriptRevision: note.generatedFromTranscriptRevision,
            provider: note.provider,
            model: note.model,
          }
        : null,
      transcript,
      recording: {
        id: recording.id,
        originalFilename: recording.originalFilename,
        mediaFormat: recording.mediaFormat,
        sizeBytes: recording.sizeBytes,
        durationMs: recording.durationMs,
        createdAt: recording.createdAt.toISOString(),
      },
    };
  });

  app.patch('/api/sessions/:id', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const { title } = parseBody(request.body, UpdateSessionTitleSchema);
    const updated = await db
      .update(voiceSessions)
      .set({ title, titleEditedAt: new Date() })
      .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId), isNull(voiceSessions.deletedAt)))
      .returning({ id: voiceSessions.id, title: voiceSessions.title });
    if (!updated[0]) {
      return reply.code(404).send({
        error: { code: ErrorCode.NotFound, message: 'Voice session not found.' },
      });
    }
    await recordAudit(db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'voice_session.rename',
      resourceKind: 'voice_session',
      resourceId: id,
      summary: updated[0].title,
    });
    await reindexSession(db, id, workspaceId);
    return { session: updated[0] };
  });
}
