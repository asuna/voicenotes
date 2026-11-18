import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  AppError,
  ErrorCode,
  composeShareUrlToken,
  hashShareToken,
  hashSessionToken,
  newId,
  newShareToken,
  type NoteBlock,
} from '@voicenotes/domain';
import {
  notes,
  shares,
  speakers as speakersTable,
  transcriptSegments,
  transcripts,
  recordings,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { renderNotePdf } from '../exports/note-pdf.js';
import { renderNoteDocx } from '../exports/note-docx.js';
import { streamRecording } from '../uploads/media.routes.js';
import { parseBody } from '../../lib/parse.js';
import { enforceRateLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

const CreateSchema = z.object({
  includeTranscript: z.boolean().default(false),
  includeAudio: z.boolean().default(false),
  password: z.string().min(6).max(200).optional(),
  expiresAt: z.string().datetime().optional(),
});

const UpdateShareSchema = z.object({ includeAudio: z.boolean() });

/**
 * Rebuilds the owner-facing link token from its stored ciphertext. A rotated
 * master key (or a share created before links were re-displayable) must not
 * break the list, so an unreadable row simply has no link to offer.
 */
function readableUrlToken(
  cipher: AppDeps['cipher'],
  shareId: string,
  tokenCipher: string | null,
): string | null {
  if (!tokenCipher) return null;
  try {
    return composeShareUrlToken(shareId, cipher.decrypt(tokenCipher));
  } catch {
    return null;
  }
}

async function assertOwnedSession(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
): Promise<void> {
  const rows = await db
    .select({ id: voiceSessions.id })
    .from(voiceSessions)
    .where(
      and(
        eq(voiceSessions.id, voiceSessionId),
        eq(voiceSessions.workspaceId, workspaceId),
        isNull(voiceSessions.deletedAt),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
}

/** Resolves a share row only when it is currently accessible. */
async function liveShare(
  db: Db,
  shareId: string,
  tokenHash: string,
  now: Date,
) {
  const rows = await db
    .select()
    .from(shares)
    .where(and(eq(shares.id, shareId), eq(shares.tokenHash, tokenHash)))
    .limit(1);
  const share = rows[0];
  if (!share) return null;
  if (share.revokedAt !== null) return null;
  if (share.expiresAt !== null && share.expiresAt <= now) return null;
  // Recycle-binned sessions kill share access immediately.
  const sessionRows = await db
    .select({ deletedAt: voiceSessions.deletedAt })
    .from(voiceSessions)
    .where(eq(voiceSessions.id, share.voiceSessionId))
    .limit(1);
  if (sessionRows[0]?.deletedAt !== null) return null;
  return share;
}


function formatExportTime(milliseconds: number, srt = false): string {
  const total = Math.max(0, Math.floor(milliseconds));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return srt ? `${clock},${String(total % 1_000).padStart(3, '0')}` : clock;
}

export function registerShareRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  // Owner: list active shares across the workspace (home rail + stats).
  app.get('/api/shares', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({
        id: shares.id,
        voiceSessionId: shares.voiceSessionId,
        sessionTitle: voiceSessions.title,
        hasPassword: sql<boolean>`${shares.passwordHash} is not null`,
        expiresAt: shares.expiresAt,
        revokedAt: shares.revokedAt,
        accessCount: shares.accessCount,
        createdAt: shares.createdAt,
      })
      .from(shares)
      .innerJoin(voiceSessions, eq(voiceSessions.id, shares.voiceSessionId))
      .where(eq(voiceSessions.workspaceId, workspaceId))
      .orderBy(desc(shares.createdAt))
      .limit(50);
    return {
      shares: rows
        .map((row) => ({
          id: row.id,
          voiceSessionId: row.voiceSessionId,
          sessionTitle: row.sessionTitle,
          hasPassword: row.hasPassword,
          expired: row.expiresAt !== null && row.expiresAt <= new Date(),
          expiresAt: row.expiresAt?.toISOString() ?? null,
          revoked: row.revokedAt !== null,
          accessCount: row.accessCount,
          createdAt: row.createdAt.toISOString(),
        }))
        .filter((share) => !share.revoked && !share.expired),
    };
  });
  // Owner: list shares of a session.
  app.get(
    '/api/sessions/:id/shares',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      await assertOwnedSession(db, id, workspaceId);
      const rows = await db
        .select({
          id: shares.id,
          tokenCipher: shares.tokenCipher,
          includeTranscript: shares.includeTranscript,
          includeAudio: shares.includeAudio,
          hasPassword: sql<boolean>`${shares.passwordHash} is not null`,
          expiresAt: shares.expiresAt,
          revokedAt: shares.revokedAt,
          lastAccessAt: shares.lastAccessAt,
          accessCount: shares.accessCount,
          createdAt: shares.createdAt,
        })
        .from(shares)
        .where(eq(shares.voiceSessionId, id))
        .orderBy(desc(shares.createdAt));
      return {
        shares: rows.map((row) => ({
          id: row.id,
          // The owner can copy the link again; it is decrypted per request and
          // never leaves this authenticated view.
          urlToken: readableUrlToken(deps.cipher, row.id, row.tokenCipher),
          includeTranscript: row.includeTranscript,
          includeAudio: row.includeAudio,
          hasPassword: row.hasPassword,
          expired: row.expiresAt !== null && row.expiresAt <= new Date(),
          expiresAt: row.expiresAt?.toISOString() ?? null,
          revoked: row.revokedAt !== null,
          lastAccessAt: row.lastAccessAt?.toISOString() ?? null,
          accessCount: row.accessCount,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  );

  // Owner: create share. Returns the raw URL token exactly once.
  app.post(
    '/api/sessions/:id/shares',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, CreateSchema);
      await assertOwnedSession(db, id, workspaceId);

      const rawToken = newShareToken();
      const inserted = await db
        .insert(shares)
        .values({
          id: newId(),
          voiceSessionId: id,
          workspaceId,
          createdBy: request.currentUser!.id,
          tokenHash: hashShareToken(rawToken),
          tokenCipher: deps.cipher.encrypt(rawToken),
          passwordHash: input.password
            ? hashSessionToken(input.password) // salted session-style hash for share passwords
            : null,
          includeTranscript: input.includeTranscript,
          includeAudio: input.includeAudio,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        })
        .returning({ id: shares.id });

      await recordAudit(db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'share.create',
        resourceKind: 'share',
        resourceId: inserted[0]!.id,
        summary: `includeTranscript=${input.includeTranscript ? 'true' : 'false'} includeAudio=${input.includeAudio ? 'true' : 'false'}`,
      });
      return reply.code(201).send({
        shareId: inserted[0]!.id,
        // Shown once; the client composes the public URL.
        urlToken: composeShareUrlToken(inserted[0]!.id, rawToken),
      });
    },
  );

  // Owner: revoke.
  app.post(
    '/api/shares/:shareId/revoke',
    { preHandler: app.requireAuth },
    async (request) => {
      const { shareId } = request.params as { shareId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const revoked = await db
        .update(shares)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(shares.id, shareId),
            eq(shares.workspaceId, workspaceId),
            isNull(shares.revokedAt),
          ),
        )
        .returning({ id: shares.id });
      if (revoked.length > 0) {
        await recordAudit(db, {
          workspaceId,
          actorUserId: request.currentUser!.id,
          action: 'share.revoke',
          resourceKind: 'share',
          resourceId: shareId,
        });
      }
      return { revoked: revoked.length > 0 };
    },
  );

  // Owner: update share settings (currently only the audio opt-in).
  app.patch(
    '/api/shares/:shareId',
    { preHandler: app.requireAuth },
    async (request) => {
      const { shareId } = request.params as { shareId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, UpdateShareSchema);
      const updated = await db
        .update(shares)
        .set({ includeAudio: input.includeAudio })
        .where(
          and(
            eq(shares.id, shareId),
            eq(shares.workspaceId, workspaceId),
            isNull(shares.revokedAt),
          ),
        )
        .returning({ id: shares.id, includeAudio: shares.includeAudio });
      if (updated.length === 0) {
        throw new AppError(ErrorCode.NotFound, 'Share not found.');
      }
      await recordAudit(db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'share.update',
        resourceKind: 'share',
        resourceId: shareId,
        summary: `includeAudio=${input.includeAudio ? 'true' : 'false'}`,
      });
      return { id: updated[0]!.id, includeAudio: updated[0]!.includeAudio };
    },
  );

  // Public: unlock (optional password) + read. Rate limited per token.
  app.get('/api/public/shares/:id', { preHandler: app.requireAuthlessContext }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { token?: string; password?: string; format?: string };
    const token = query.token ?? '';
    const format = query.format;
    const password = query.password;

    const callerKey = `${id}:${request.ip}`;
    try {
      await enforceRateLimit(deps.redis, { name: 'share_unlock', limit: 30, windowSeconds: 300 }, callerKey);
    } catch (error) {
      const rateError = error as { code?: string };
      if (rateError.code === ErrorCode.RateLimited) {
        return reply.code(429).send({
          error: { code: ErrorCode.RateLimited, message: 'Too many attempts.' },
        });
      }
      throw error;
    }

    if (!token) {
      return reply.code(401).send({ error: { code: ErrorCode.Unauthorized, message: 'Share token required.' } });
    }
    // The URL token is "<shareId>.<rawToken>"; strip the id before hashing.
    const separator = token.indexOf('.');
    const rawToken = separator > 0 ? token.slice(separator + 1) : token;
    if (rawToken.length < 32) {
      return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Share not available.' } });
    }
    const tokenHash = hashShareToken(rawToken);
    const share = await liveShare(db, id, tokenHash, new Date());
    if (!share) {
      return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Share not available.' } });
    }

    if (share.passwordHash !== null) {
      if (!password) {
        return reply.code(401).send({
          error: { code: ErrorCode.Unauthorized, message: 'Password required.', details: { passwordRequired: true } },
        });
      }
      if (hashSessionToken(password) !== share.passwordHash) {
        return reply.code(403).send({ error: { code: ErrorCode.InvalidCredentials, message: 'Wrong password.' } });
      }
    }

    const sessionRows = await db
      .select({ durationMs: recordings.durationMs })
      .from(recordings)
      .where(eq(recordings.voiceSessionId, share.voiceSessionId))
      .limit(1);
    const noteRows = await db
      .select({ title: notes.title, markdown: notes.markdown })
      .from(notes)
      .where(eq(notes.voiceSessionId, share.voiceSessionId))
      .limit(1);
    const note = noteRows[0] ?? null;

    let transcript = null;
    if (share.includeTranscript) {
      const transcriptRows = await db
        .select({ id: transcripts.id, language: transcripts.language })
        .from(transcripts)
        .where(eq(transcripts.voiceSessionId, share.voiceSessionId))
        .limit(1);
      if (transcriptRows[0]) {
        const segments = await db
          .select({
            startMs: transcriptSegments.startMs,
            endMs: transcriptSegments.endMs,
            text: transcriptSegments.text,
            speaker: sql<string | null>`coalesce(${speakersTable.displayName}, ${speakersTable.providerLabel})`,
          })
          .from(transcriptSegments)
          .leftJoin(speakersTable, eq(speakersTable.id, transcriptSegments.speakerId))
          .where(eq(transcriptSegments.transcriptId, transcriptRows[0].id))
          .orderBy(transcriptSegments.seq);
        transcript = {
          language: transcriptRows[0].language,
          segments: segments.map((segment) => ({
            startMs: segment.startMs,
            endMs: segment.endMs,
            text: segment.text,
            speaker: segment.speaker,
          })),
        };
      }
    }

    await db
      .update(shares)
      .set({ lastAccessAt: new Date(), accessCount: sql`${shares.accessCount} + 1` })
      .where(eq(shares.id, share.id));

    reply.header('x-robots-tag', 'noindex, nofollow');
    if (format) {
      if (!['md', 'txt', 'pdf', 'docx', 'srt'].includes(format)) {
        return reply.code(400).send({ error: { code: ErrorCode.ValidationError, message: 'Unsupported export format.' } });
      }
      if (!transcript) {
        return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Transcript not available for export.' } });
      }

      const title = 'Transcript';
      const lines = transcript.segments.map((segment) => {
        const speaker = segment.speaker ? `${segment.speaker}: ` : '';
        return `${formatExportTime(segment.startMs)} ${speaker}${segment.text}`;
      });
      let content: string | Buffer;
      let contentType: string;
      if (format === 'md') {
        content = `# ${title}\n\n${lines.join('\n\n')}\n`;
        contentType = 'text/markdown; charset=utf-8';
      } else if (format === 'txt') {
        content = `${lines.join('\n')}\n`;
        contentType = 'text/plain; charset=utf-8';
      } else if (format === 'srt') {
        content = `${transcript.segments.map((segment, index) => {
          const speaker = segment.speaker ? `${segment.speaker}: ` : '';
          return `${index + 1}\n${formatExportTime(segment.startMs, true)} --> ${formatExportTime(Math.max(segment.startMs, segment.endMs), true)}\n${speaker}${segment.text}`;
        }).join('\n\n')}\n`;
        contentType = 'application/x-subrip; charset=utf-8';
      } else {
        const blocks: NoteBlock[] = transcript.segments.map((segment) => ({
          type: 'paragraph',
          text: `${formatExportTime(segment.startMs)} ${segment.speaker ? `${segment.speaker}: ` : ''}${segment.text}`,
        }));
        content = format === 'pdf' ? await renderNotePdf(title, blocks) : await renderNoteDocx(title, blocks);
        contentType = format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      }
      reply.header('content-type', contentType);
      reply.header('content-disposition', `attachment; filename=transcript.${format}`);
      return reply.send(content);
    }
    return {
      note: note ? { title: note.title, markdown: note.markdown } : null,
      transcript,
      includeAudio: share.includeAudio,
      durationMs: sessionRows[0]?.durationMs ?? 0,
    };
  });

  // Opt-in public audio streaming: only when the share explicitly allows it.
  // The recording file itself never leaves media storage otherwise.
  app.get(
    '/api/public/shares/:id/audio',
    { preHandler: app.requireAuthlessContext },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as { token?: string; password?: string };
      const token = query.token ?? '';
      const password = query.password;

      // Playback and seeking issue several range requests; keep a separate,
      // more generous bucket than the content unlock limit.
      const callerKey = `${id}:${request.ip}`;
      try {
        await enforceRateLimit(deps.redis, { name: 'share_audio', limit: 120, windowSeconds: 300 }, callerKey);
      } catch (error) {
        const rateError = error as { code?: string };
        if (rateError.code === ErrorCode.RateLimited) {
          return reply.code(429).send({
            error: { code: ErrorCode.RateLimited, message: 'Too many attempts.' },
          });
        }
        throw error;
      }

      if (!token) {
        return reply.code(401).send({ error: { code: ErrorCode.Unauthorized, message: 'Share token required.' } });
      }
      const separator = token.indexOf('.');
      const rawToken = separator > 0 ? token.slice(separator + 1) : token;
      if (rawToken.length < 32) {
        return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Share not available.' } });
      }
      const share = await liveShare(db, id, hashShareToken(rawToken), new Date());
      if (!share || !share.includeAudio) {
        return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Share not available.' } });
      }

      if (share.passwordHash !== null) {
        if (!password) {
          return reply.code(401).send({
            error: { code: ErrorCode.Unauthorized, message: 'Password required.', details: { passwordRequired: true } },
          });
        }
        if (hashSessionToken(password) !== share.passwordHash) {
          return reply.code(403).send({ error: { code: ErrorCode.InvalidCredentials, message: 'Wrong password.' } });
        }
      }

      const rows = await db
        .select({
          storageKey: recordings.storageKey,
          sizeBytes: recordings.sizeBytes,
          mediaFormat: recordings.mediaFormat,
        })
        .from(recordings)
        .where(eq(recordings.voiceSessionId, share.voiceSessionId))
        .limit(1);
      if (!rows[0]) {
        return reply.code(404).send({ error: { code: 'not_found', message: 'Recording not found.' } });
      }
      return streamRecording(deps, request, reply, rows[0]);
    },
  );
}

// Public share reads are unauthenticated but rate limited above.
declare module 'fastify' {
  interface FastifyInstance {
    requireAuthlessContext: (request: import('fastify').FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}
