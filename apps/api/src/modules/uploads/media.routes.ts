import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { recordings, voiceSessions } from '@voicenotes/db';
import type { AppDeps } from '../../app-deps.js';

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const [, startRaw, endRaw] = match;
  if (startRaw === '' && endRaw === '') return 'invalid';
  let start: number;
  let end: number;
  if (startRaw === '') {
    // suffix range: last N bytes
    const suffix = Number(endRaw);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === '' ? size - 1 : Number(endRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return 'invalid';
  }
  if (start > end || start >= size) return 'invalid';
  end = Math.min(end, size - 1);
  return { start, end };
}

export interface RecordingFile {
  storageKey: string;
  sizeBytes: number;
  mediaFormat: string | null;
}

/**
 * Stats the object, resolves the Range header and streams the recording.
 * Shared by the owner endpoint and the opt-in public share audio endpoint.
 */
export async function streamRecording(
  deps: AppDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  recording: RecordingFile,
): Promise<FastifyReply> {
  const stat = await deps.mediaStore.stat(recording.storageKey);
  if (!stat) {
    // The row exists but the object does not: usually a media volume that
    // moved between releases. A distinct code lets the player explain it.
    return reply.code(404).send({
      error: {
        code: 'recording_missing',
        message:
          'The recording file is missing from media storage. Restore the media volume or run media:repair.',
      },
    });
  }

  const range = parseRange(request.headers.range, stat.size);
  if (range === 'invalid') {
    return reply
      .code(416)
      .header('content-range', `bytes */${stat.size}`)
      .send({ error: { code: 'validation_error', message: 'Invalid range.' } });
  }

  const contentType = recording.mediaFormat === 'mp4' || recording.mediaFormat === 'mov' || recording.mediaFormat === 'm4a'
    ? 'video/mp4'
    : recording.mediaFormat === 'webm'
      ? 'video/webm'
      : recording.mediaFormat === 'ogg'
        ? 'audio/ogg'
        : recording.mediaFormat === 'flac'
          ? 'audio/flac'
          : recording.mediaFormat === 'wav'
            ? 'audio/wav'
            : 'audio/mpeg';

  reply.header('accept-ranges', 'bytes');
  reply.type(contentType);

  if (range === null) {
    reply.header('content-length', stat.size);
    const stream = await deps.mediaStore.read(recording.storageKey);
    return reply.code(200).send(stream);
  }

  const stream = await deps.mediaStore.readRange(recording.storageKey, range.start, range.end);
  reply.header('content-range', `bytes ${range.start}-${range.end}/${stat.size}`);
  reply.header('content-length', range.end - range.start + 1);
  return reply.code(206).send(stream);
}

/**
 * Authenticated media streaming with Range support. The recording must belong
 * to the caller's workspace; public shares only gain media access through the
 * share's explicit `include_audio` opt-in (share.routes.ts).
 */
export function registerMediaRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/sessions/:id/recording', { preHandler: app.requireAuth }, async (request, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;

    const rows = await deps.db
      .select({
        storageKey: recordings.storageKey,
        sizeBytes: recordings.sizeBytes,
        mediaFormat: recordings.mediaFormat,
      })
      .from(recordings)
      .innerJoin(voiceSessions, eq(voiceSessions.id, recordings.voiceSessionId))
      .where(and(eq(recordings.voiceSessionId, id), eq(recordings.workspaceId, workspaceId)))
      .limit(1);
    const recording = rows[0];
    if (!recording) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Recording not found.' } });
    }
    return streamRecording(deps, request, reply, recording);
  });
}
