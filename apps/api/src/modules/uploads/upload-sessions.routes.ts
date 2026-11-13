import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { and, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  AppError,
  ErrorCode,
  MEDIA_FORMAT_SPECS,
  UPLOAD_SESSION_TTL_MS,
  detectMediaFormat,
  newId,
  newMediaKey,
  UploadOptionsSchema,
  type MediaFormat,
  type MediaStore,
  type UploadOptions,
  type UploadSessionStatus,
} from '@voicenotes/domain';
import { recordings, uploadSessions, voiceSessions, type Db } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import { assertProbeAllowed, probeMedia } from '../../lib/media/probe.js';
import { resolveProviderConfig } from '../providers/provider.service.js';
import { createVoiceSessionWithRecording } from './uploads.routes.js';
import { enqueueTranscriptionStage } from '../processing/processing.service.js';
import { reindexSession } from '../discovery/discovery.routes.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

const HEAD_BYTES = 64;

interface SessionRow {
  id: string;
  workspaceId: string;
  createdById: string;
  storageKey: string;
  originalFilename: string;
  declaredSizeBytes: number | null;
  status: UploadSessionStatus;
  chunkSize: number;
  checksumSha256: string | null;
  options: UploadOptions;
  completedVoiceSessionId: string | null;
  expiresAt: Date;
}

async function loadOwnedSession(
  db: Db,
  sessionId: string,
  workspaceId: string,
): Promise<SessionRow> {
  const rows = await db
    .select()
    .from(uploadSessions)
    .where(and(eq(uploadSessions.id, sessionId), eq(uploadSessions.workspaceId, workspaceId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError(ErrorCode.NotFound, 'Upload session not found.');
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdById: row.createdBy,
    storageKey: row.storageKey,
    originalFilename: row.originalFilename,
    declaredSizeBytes: row.declaredSizeBytes,
    status: row.status,
    chunkSize: row.chunkSize,
    checksumSha256: row.checksumSha256,
    options: UploadOptionsSchema.parse(row.options ?? {}),
    completedVoiceSessionId: row.completedVoiceSessionId,
    expiresAt: row.expiresAt,
  };
}

function assertOpen(session: SessionRow): void {
  if (session.status !== 'open') {
    throw new AppError(ErrorCode.UploadSessionNotOpen, 'This upload session is no longer open.');
  }
  if (session.expiresAt <= new Date()) {
    throw new AppError(ErrorCode.UploadSessionExpired, 'This upload session has expired.');
  }
}

async function receivedBytes(store: MediaStore, session: SessionRow): Promise<number> {
  return (await store.stat(session.storageKey))?.size ?? 0;
}

async function readHead(store: MediaStore, key: string, bytes: number): Promise<Buffer> {
  const stream = await store.readRange(key, 0, bytes - 1);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function hashStoredObject(store: MediaStore, session: SessionRow): Promise<string> {
  const hash = createHash('sha256');
  const stream = await store.read(session.storageKey);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export interface CompletedUploadResult {
  voiceSessionId: string;
  recordingId: string;
  title: string;
  durationMs: number;
  sizeBytes: number;
}

/** Idempotent one-shot completion; repeated calls return the original result. */
export async function completeUploadSession(
  deps: AppDeps,
  session: SessionRow,
  clientChecksum: string | undefined,
): Promise<CompletedUploadResult> {
  const { db, mediaStore } = deps;

  if (session.completedVoiceSessionId) {
    const rows = await db
      .select({
        voiceSessionId: voiceSessions.id,
        recordingId: recordings.id,
        title: voiceSessions.title,
        durationMs: recordings.durationMs,
        sizeBytes: recordings.sizeBytes,
      })
      .from(voiceSessions)
      .innerJoin(recordings, eq(recordings.voiceSessionId, voiceSessions.id))
      .where(eq(voiceSessions.id, session.completedVoiceSessionId))
      .limit(1);
    const row = rows[0];
    if (row) return row;
  }

  const checksum = session.checksumSha256 ?? (await hashStoredObject(mediaStore, session));
  if (clientChecksum !== undefined && clientChecksum !== '' && clientChecksum !== checksum) {
    throw new AppError(
      ErrorCode.ChecksumMismatch,
      'Stored bytes do not match the expected checksum.',
    );
  }

  const size = await receivedBytes(mediaStore, session);
  if (session.declaredSizeBytes !== null && session.declaredSizeBytes !== size) {
    throw new AppError(ErrorCode.MediaSizeMismatch, 'Stored size does not match the declared size.');
  }
  if (size === 0) {
    throw new AppError(ErrorCode.ValidationError, 'No bytes were uploaded.');
  }

  const head = await readHead(mediaStore, session.storageKey, HEAD_BYTES);
  const detected = detectMediaFormat(head);
  if (!detected) {
    throw new AppError(ErrorCode.MediaUnsupported, 'This media format is not supported.');
  }
  const spec = MEDIA_FORMAT_SPECS.find((candidate) => candidate.format === detected)!;
  const probe = await probeMedia(mediaStore.localPath(session.storageKey));
  assertProbeAllowed(probe, {
    allowedProbeNames: spec.probeNames,
    maxDurationMs: deps.env.VN_MAX_MEDIA_DURATION_MS,
  });

  const title =
    session.originalFilename.replace(/\.[a-z0-9]+$/i, '').slice(0, 180) || session.originalFilename;

  const result = await db.transaction(async (tx) => {
    const created = await createVoiceSessionWithRecording(tx, {
      workspaceId: session.workspaceId,
      userId: session.createdById,
      title,
      originalFilename: session.originalFilename,
      mediaFormat: detected as MediaFormat,
      storageKey: session.storageKey,
      sizeBytes: size,
      durationMs: probe.durationMs,
      checksum,
      probe: {
        formatName: probe.formatName,
        hasAudio: probe.hasAudio,
        hasVideo: probe.hasVideo,
        audioCodec: probe.audioCodec,
        videoCodec: probe.videoCodec,
      },
      options: session.options,
    });
    await tx
      .update(uploadSessions)
      .set({
        status: 'completed',
        checksumSha256: checksum,
        completedVoiceSessionId: created.voiceSessionId,
        updatedAt: new Date(),
      })
      .where(eq(uploadSessions.id, session.id));
    return created;
  });
  return result;
}

const CreateSessionSchema = z.object({
  filename: z.string().min(1).max(255),
  sizeBytes: z.number().int().min(1).optional(),
  options: UploadOptionsSchema.optional(),
});

const CompleteSchema = z.object({
  checksum: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});

export function registerUploadSessionRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, mediaStore } = deps;

  app.post(
    '/api/uploads/sessions',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const body = parseBody(request.body, CreateSessionSchema);
      const resolved = await resolveProviderConfig(
        db,
        deps.cipher,
        request.workspaceContext!.workspaceId,
        'transcription',
      );
      if (!resolved) {
        throw new AppError(
          ErrorCode.ProviderNotConfigured,
          'No transcription provider is configured yet.',
        );
      }
      if (body.sizeBytes !== undefined && body.sizeBytes > deps.env.VN_MAX_UPLOAD_BYTES) {
        throw new AppError(ErrorCode.MediaTooLarge, 'The file is larger than the upload limit.');
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + UPLOAD_SESSION_TTL_MS);
      const id = newId();
      await db.insert(uploadSessions).values({
        id,
        workspaceId: request.workspaceContext!.workspaceId,
        createdBy: request.currentUser!.id,
        storageKey: newMediaKey(),
        originalFilename: basename(body.filename || 'recording').slice(0, 180),
        declaredSizeBytes: body.sizeBytes ?? null,
        status: 'open',
        chunkSize: deps.env.VN_UPLOAD_CHUNK_BYTES,
        options: body.options ?? {},
        expiresAt,
        createdAt: now,
        updatedAt: now,
      });
      return reply.code(201).send({
        id,
        chunkSize: deps.env.VN_UPLOAD_CHUNK_BYTES,
        expiresAt: expiresAt.toISOString(),
        receivedBytes: 0,
      });
    },
  );

  app.get('/api/uploads/sessions/:id', { preHandler: app.requireAuth }, async (request) => {
    const session = await loadOwnedSession(
      db,
      (request.params as { id: string }).id,
      request.workspaceContext!.workspaceId,
    );
    return {
      id: session.id,
      status: session.status,
      chunkSize: session.chunkSize,
      expiresAt: session.expiresAt.toISOString(),
      receivedBytes: session.status === 'open' ? await receivedBytes(mediaStore, session) : null,
    };
  });

  app.put(
    '/api/uploads/sessions/:id/parts',
    {
      preHandler: app.requireAuth,
      bodyLimit: deps.env.VN_UPLOAD_CHUNK_BYTES + 64 * 1024,
    },
    async (request, reply) => {
      const session = await loadOwnedSession(
        db,
        (request.params as { id: string }).id,
        request.workspaceContext!.workspaceId,
      );
      assertOpen(session);

      const offset = Number((request.query as { offset?: string }).offset);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new AppError(ErrorCode.ValidationError, 'offset is required.');
      }
      const bodyBuffer = request.body as Buffer | undefined;
      if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length === 0) {
        throw new AppError(ErrorCode.ValidationError, 'Part body is required.');
      }
      if (offset + bodyBuffer.length > deps.env.VN_MAX_UPLOAD_BYTES) {
        throw new AppError(ErrorCode.MediaTooLarge, 'The file is larger than the upload limit.', {
          limit: deps.env.VN_MAX_UPLOAD_BYTES,
          received: offset + bodyBuffer.length,
        });
      }

      const result = await mediaStore.appendPart(session.storageKey, bodyBuffer, offset);
      return reply.code(200).send({
        offset,
        size: bodyBuffer.length,
        storedBytes: await receivedBytes(mediaStore, session),
        duplicate: result === 'duplicate',
      });
    },
  );

  app.post(
    '/api/uploads/sessions/:id/complete',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const session = await loadOwnedSession(
        db,
        (request.params as { id: string }).id,
        request.workspaceContext!.workspaceId,
      );
      const body = parseBody(request.body ?? {}, CompleteSchema);
      const result = await completeUploadSession(deps, session, body.checksum);
      await recordAudit(db, {
        workspaceId: session.workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'voice_session.create',
        resourceKind: 'voice_session',
        resourceId: result.voiceSessionId,
        summary: result.title,
      });
      await enqueueTranscriptionStage(deps, result.voiceSessionId, session.workspaceId);
      await reindexSession(db, result.voiceSessionId, session.workspaceId);
      return reply.code(201).send(result);
    },
  );

  app.post(
    '/api/uploads/sessions/:id/cancel',
    { preHandler: app.requireAuth },
    async (request) => {
      const session = await loadOwnedSession(
        db,
        (request.params as { id: string }).id,
        request.workspaceContext!.workspaceId,
      );
      if (session.status === 'open' || session.status === 'expired') {
        await mediaStore.delete(session.storageKey);
        await db
          .update(uploadSessions)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(eq(uploadSessions.id, session.id));
      }
      return { cancelled: true };
    },
  );
}
