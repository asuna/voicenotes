import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import {
  speakers as speakersTable,
  transcriptSegments,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';
import { captureVersion } from '../versions/version.service.js';

const SegmentEditsSchema = z.object({
  expectedRevision: z.number().int().min(1),
  segments: z
    .array(z.object({ id: z.string().uuid(), text: z.string().trim().min(1).max(10_000) }))
    .min(1)
    .max(500),
});

const SpeakerEditSchema = z.object({
  expectedRevision: z.number().int().min(1),
  displayName: z.string().trim().min(1).max(80),
});

const MergeSchema = z.object({
  expectedRevision: z.number().int().min(1),
  segmentIds: z.array(z.string().uuid()).length(2),
});

/**
 * Transcript revision mutations: segment edits, speaker renames, adjacent
 * merges. Each successful mutation bumps the transcript revision inside the
 * same transaction as the data change; `expectedRevision` is the CAS.
 */
export function registerTranscriptRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.patch(
    '/api/sessions/:id/transcript',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, SegmentEditsSchema);

      try {
        const result = await deps.db.transaction(async (tx) => {
          const owned = await tx
            .select({ id: transcripts.id, revision: transcripts.revision })
            .from(transcripts)
            .where(
              and(
                eq(transcripts.voiceSessionId, id),
                eq(transcripts.workspaceId, workspaceId),
              ),
            )
            .limit(1)
            .for('update');
          const transcript = owned[0];
          if (!transcript) {
            throw new AppError(ErrorCode.NotFound, 'Transcript not found.');
          }
          if (transcript.revision !== input.expectedRevision) {
            throw new AppError(ErrorCode.Conflict, 'The transcript changed. Reload and reapply.', {
              currentRevision: transcript.revision,
            });
          }

          for (const edit of input.segments) {
            const updated = await tx
              .update(transcriptSegments)
              .set({ text: edit.text, editedAt: new Date() })
              .where(
                and(
                  eq(transcriptSegments.id, edit.id),
                  eq(transcriptSegments.transcriptId, transcript.id),
                ),
              )
              .returning({ id: transcriptSegments.id });
            if (updated.length === 0) {
              throw new AppError(ErrorCode.NotFound, 'Segment not found in this transcript.');
            }
          }

          const revision = transcript.revision + 1;
          await tx
            .update(transcripts)
            .set({ revision, updatedAt: new Date() })
            .where(eq(transcripts.id, transcript.id));
          await captureVersion(tx, {
            workspaceId,
            voiceSessionId: id,
            kind: 'transcript',
            source: 'edited',
          });
          return { revision };
        });
        await recordAudit(deps.db, {
          workspaceId,
          actorUserId: request.currentUser!.id,
          action: 'transcript.edit',
          resourceKind: 'voice_session',
          resourceId: id,
          summary: `${input.segments.length} segment(s)`,
        });
        return reply.code(200).send({ revision: result.revision });
      } catch (error) {
        if (error instanceof AppError) {
          return reply.code(error.httpStatus).send({
            error: {
              code: error.code,
              message: error.message,
              details: error.details,
            },
          });
        }
        throw error;
      }
    },
  );

  app.patch(
    '/api/sessions/:id/speakers/:speakerId',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id, speakerId } = request.params as { id: string; speakerId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, SpeakerEditSchema);

      try {
        const result = await deps.db.transaction(async (tx) => {
          const owned = await tx
            .select({ id: transcripts.id, revision: transcripts.revision })
            .from(transcripts)
            .where(
              and(
                eq(transcripts.voiceSessionId, id),
                eq(transcripts.workspaceId, workspaceId),
              ),
            )
            .limit(1)
            .for('update');
          const transcript = owned[0];
          if (!transcript) throw new AppError(ErrorCode.NotFound, 'Transcript not found.');
          if (transcript.revision !== input.expectedRevision) {
            throw new AppError(ErrorCode.Conflict, 'The transcript changed. Reload and reapply.', {
              currentRevision: transcript.revision,
            });
          }

          // Renaming a speaker is metadata: segments reference the speaker row,
          // so every segment reflects the new name without copying text.
          const updated = await tx
            .update(speakersTable)
            .set({ displayName: input.displayName })
            .where(and(eq(speakersTable.id, speakerId), eq(speakersTable.voiceSessionId, id)))
            .returning({ id: speakersTable.id });
          if (updated.length === 0) {
            throw new AppError(ErrorCode.NotFound, 'Speaker not found.');
          }

          const revision = transcript.revision + 1;
          await tx
            .update(transcripts)
            .set({ revision, updatedAt: new Date() })
            .where(eq(transcripts.id, transcript.id));
          await captureVersion(tx, {
            workspaceId,
            voiceSessionId: id,
            kind: 'transcript',
            source: 'edited',
          });
          return { revision };
        });
        await recordAudit(deps.db, {
          workspaceId,
          actorUserId: request.currentUser!.id,
          action: 'transcript.speaker.rename',
          resourceKind: 'voice_session',
          resourceId: id,
          summary: input.displayName,
        });
        return reply.code(200).send({ revision: result.revision });
      } catch (error) {
        if (error instanceof AppError) {
          return reply.code(error.httpStatus).send({
            error: { code: error.code, message: error.message, details: error.details },
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/api/sessions/:id/transcript/merge',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, MergeSchema);

      try {
        const result = await deps.db.transaction(async (tx) => {
          const owned = await tx
            .select({ id: transcripts.id, revision: transcripts.revision })
            .from(transcripts)
            .where(
              and(
                eq(transcripts.voiceSessionId, id),
                eq(transcripts.workspaceId, workspaceId),
              ),
            )
            .limit(1)
            .for('update');
          const transcript = owned[0];
          if (!transcript) throw new AppError(ErrorCode.NotFound, 'Transcript not found.');
          if (transcript.revision !== input.expectedRevision) {
            throw new AppError(ErrorCode.Conflict, 'The transcript changed. Reload and reapply.', {
              currentRevision: transcript.revision,
            });
          }

          const pair = await tx
            .select({
              id: transcriptSegments.id,
              seq: transcriptSegments.seq,
              startMs: transcriptSegments.startMs,
              endMs: transcriptSegments.endMs,
              text: transcriptSegments.text,
              speakerId: transcriptSegments.speakerId,
            })
            .from(transcriptSegments)
            .where(
              and(
                eq(transcriptSegments.transcriptId, transcript.id),
                inArray(transcriptSegments.id, input.segmentIds),
              ),
            )
            .orderBy(asc(transcriptSegments.seq));

          if (pair.length !== 2) {
            throw new AppError(ErrorCode.ValidationError, 'Both segments must belong to this transcript.');
          }
          const [first, second] = pair;
          if (second!.seq !== first!.seq + 1) {
            throw new AppError(ErrorCode.ValidationError, 'Only adjacent segments can be merged.');
          }

          const mergedText = `${first!.text} ${second!.text}`.trim();
          await tx
            .update(transcriptSegments)
            .set({
              text: mergedText,
              endMs: Math.max(first!.endMs, second!.endMs),
              editedAt: new Date(),
            })
            .where(eq(transcriptSegments.id, first!.id));
          await tx.delete(transcriptSegments).where(eq(transcriptSegments.id, second!.id));

          const revision = transcript.revision + 1;
          await tx
            .update(transcripts)
            .set({ revision, updatedAt: new Date() })
            .where(eq(transcripts.id, transcript.id));
          await captureVersion(tx, {
            workspaceId,
            voiceSessionId: id,
            kind: 'transcript',
            source: 'edited',
          });
          return { revision, mergedText };
        });
        await recordAudit(deps.db, {
          workspaceId,
          actorUserId: request.currentUser!.id,
          action: 'transcript.merge',
          resourceKind: 'voice_session',
          resourceId: id,
        });
        return reply.code(200).send({ revision: result.revision, text: result.mergedText });
      } catch (error) {
        if (error instanceof AppError) {
          return reply.code(error.httpStatus).send({
            error: { code: error.code, message: error.message, details: error.details },
          });
        }
        throw error;
      }
    },
  );
}
