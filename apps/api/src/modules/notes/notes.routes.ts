import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  AppError,
  ErrorCode,
  NoteBlockSchema,
  projectNote,
  type NoteBlock,
} from '@voicenotes/domain';
import { notes, voiceSessions } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';
import { enqueueSummaryStage } from '../processing/processing.service.js';
import { reindexSession } from '../discovery/discovery.routes.js';
import { captureVersion } from '../versions/version.service.js';

const UpdateNoteSchema = z.object({
  title: z.string().trim().min(1).max(180).optional(),
  blocks: z.array(NoteBlockSchema).max(2000).optional(),
  expectedVersion: z.number().int().min(1),
});

/** Manual (re)generation entry point for the summary stage. */
export function registerNoteRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post(
    '/api/sessions/:id/stages/summary/generate',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const owned = await deps.db
        .select({ id: voiceSessions.id })
        .from(voiceSessions)
        .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId)))
        .limit(1);
      if (!owned[0]) {
        return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Voice session not found.' } });
      }
      const result = await enqueueSummaryStage(deps, id, workspaceId);
      if ('conflict' in result) {
        const messages: Record<string, string> = {
          note_exists: 'A note already exists. Regeneration with preview arrives later.',
          no_transcript: 'A transcript is required before generating a note.',
          stage_active: 'Note generation is already in progress.',
        };
        return reply.code(409).send({
          error: { code: ErrorCode.Conflict, message: messages[result.conflict], details: { reason: result.conflict } },
        });
      }
      await recordAudit(deps.db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'voice_session.note_generate',
        resourceKind: 'voice_session',
        resourceId: id,
      });
      return reply.code(202).send({ queued: true });
    },
  );

  app.patch('/api/sessions/:id/note', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, UpdateNoteSchema);

    const rows = await deps.db
      .select()
      .from(notes)
      .where(and(eq(notes.voiceSessionId, id), eq(notes.workspaceId, workspaceId)))
      .limit(1);
    const note = rows[0];
    if (!note) {
      return reply.code(404).send({ error: { code: ErrorCode.NotFound, message: 'Note not found.' } });
    }
    if (note.version !== input.expectedVersion) {
      return reply.code(409).send({
        error: {
          code: ErrorCode.Conflict,
          message: 'The note changed elsewhere. Reload to see the current version.',
          details: { currentVersion: note.version, title: note.title },
        },
      });
    }

    const blocks: NoteBlock[] = input.blocks ?? (note.blocks as NoteBlock[]);
    const projections = projectNote(blocks);
    const title = input.title ?? note.title;
    const titleEdited = input.title !== undefined && input.title !== note.title;

    const updated = await deps.db
      .update(notes)
      .set({
        title,
        blocks,
        markdown: projections.markdown,
        plaintext: projections.plaintext,
        version: note.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(notes.id, note.id), eq(notes.version, input.expectedVersion)))
      .returning({
        id: notes.id,
        title: notes.title,
        blocks: notes.blocks,
        markdown: notes.markdown,
        version: notes.version,
        generatedFromTranscriptRevision: notes.generatedFromTranscriptRevision,
        provider: notes.provider,
        model: notes.model,
      });
    const savedNote = updated[0];
    if (!savedNote) {
      return reply.code(409).send({
        error: { code: ErrorCode.Conflict, message: 'The note changed elsewhere. Reload to see the current version.' },
      });
    }

    // Snapshot the saved note so the edit is undoable from the version list.
    await captureVersion(deps.db, {
      workspaceId,
      voiceSessionId: id,
      kind: 'note',
      source: 'edited',
      provider: savedNote.provider,
      model: savedNote.model,
    });
    await recordAudit(deps.db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'note.edit',
      resourceKind: 'note',
      resourceId: id,
      summary: `v${savedNote.version}`,
    });

    // Manual title edits are protected from model suggestions later on.
    if (titleEdited) {
      await deps.db
        .update(voiceSessions)
        .set({ titleEditedAt: new Date() })
        .where(eq(voiceSessions.id, id));
    }
    await reindexSession(deps.db, id, workspaceId);
    return savedNote;
  });
}
