import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode, newId, NoteBlockSchema, projectNote } from '@voicenotes/domain';
import {
  actionItems,
  notePreviews,
  notes,
  processingStages,
  transcripts,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';

const CreatePreviewSchema = z.object({}).passthrough();

async function assertOwnedSession(
  db: Db,
  voiceSessionId: string,
  workspaceId: string,
): Promise<void> {
  const rows = await db
    .select({ id: voiceSessions.id })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  if (!rows[0]) throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
}

/**
 * Note preview lifecycle: regenerate → one candidate at a time → compare →
 * accept (atomic replace) or reject (no-op). Stale candidates require explicit
 * confirmation when the transcript moved on during generation.
 */
export function registerNotePreviewRoutes(app: FastifyInstance, deps: AppDeps): void {
  // Start regeneration: creates the preview row + a preview-purpose stage.
  app.post(
    '/api/sessions/:id/note-preview',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      parseBody(request.body ?? {}, CreatePreviewSchema);
      await assertOwnedSession(deps.db, id, workspaceId);

      // One unprocessed preview at a time.
      const pending = await deps.db
        .select({ id: notePreviews.id, status: notePreviews.status })
        .from(notePreviews)
        .where(and(eq(notePreviews.voiceSessionId, id), eq(notePreviews.status, 'generating')))
        .limit(1);
      if (pending[0]) {
        return reply.code(409).send({
          error: {
            code: ErrorCode.Conflict,
            message: 'A preview is already being generated.',
            details: { reason: 'preview_active' },
          },
        });
      }
      // Also refuse while a current-note generation is mid-flight.
      const activeStage = await deps.db
        .select({ id: processingStages.id })
        .from(processingStages)
        .where(
          and(
            eq(processingStages.voiceSessionId, id),
            eq(processingStages.stage, 'summary'),
            eq(processingStages.purpose, 'current'),
            eq(processingStages.status, 'running'),
          ),
        )
        .limit(1);
      if (activeStage[0]) {
        return reply.code(409).send({
          error: {
            code: ErrorCode.Conflict,
            message: 'Note generation is already in progress.',
            details: { reason: 'stage_active' },
          },
        });
      }

      const transcriptRows = await deps.db
        .select({ revision: transcripts.revision })
        .from(transcripts)
        .where(eq(transcripts.voiceSessionId, id))
        .limit(1);
      if (!transcriptRows[0]) {
        return reply.code(409).send({
          error: {
            code: ErrorCode.Conflict,
            message: 'A transcript is required before generating a note.',
            details: { reason: 'no_transcript' },
          },
        });
      }

      const resolved = await (async () => {
        const { resolveProviderConfig } = await import('../providers/provider.service.js');
        return resolveProviderConfig(deps.db, deps.cipher, workspaceId, 'summary');
      })();
      if (!resolved) {
        throw new AppError(ErrorCode.ProviderNotConfigured, 'No summary provider is configured.');
      }

      const previewId = newId();
      const freshStageId = newId();
      const stageId = await deps.db.transaction(async (tx) => {
        // Reuse an existing preview stage or create one; the FK requires the
        // stage row to exist before the preview references it.
        const reused = await tx
          .update(processingStages)
          .set({
            status: 'pending',
            purpose: 'preview',
            providerSnapshot: {
              provider: resolved.meta.provider,
              model: resolved.meta.model,
              baseUrl: resolved.meta.baseUrl,
            },
            cancelRequestedAt: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(processingStages.voiceSessionId, id),
              eq(processingStages.stage, 'summary'),
              eq(processingStages.purpose, 'preview'),
            ),
          )
          .returning({ id: processingStages.id });
        if (reused.length > 0) return reused[0]!.id;
        await tx.insert(processingStages).values({
          id: freshStageId,
          voiceSessionId: id,
          workspaceId,
          stage: 'summary',
          purpose: 'preview',
          status: 'pending',
          providerSnapshot: {
            provider: resolved.meta.provider,
            model: resolved.meta.model,
            baseUrl: resolved.meta.baseUrl,
          },
        });
        return freshStageId;
      });
      await deps.db.insert(notePreviews).values({
        id: previewId,
        voiceSessionId: id,
        workspaceId,
        stageId,
        status: 'generating',
      });
      await deps.processingQueue.add(
        'summary',
        { idempotencyKey: `${stageId}:preview`, stageId, voiceSessionId: id, stage: 'summary' },
        { removeOnComplete: 100, removeOnFail: 100 },
      );
      return reply.code(202).send({ previewId, queued: true });
    },
  );

  // Preview status for polling.
  app.get(
    '/api/sessions/:id/note-preview/latest',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      await assertOwnedSession(deps.db, id, workspaceId);
      const rows = await deps.db
        .select()
        .from(notePreviews)
        .where(eq(notePreviews.voiceSessionId, id))
        .orderBy(desc(notePreviews.createdAt))
        .limit(1);
      const preview = rows[0];
      if (!preview) return { preview: null };
      return {
        preview: {
          id: preview.id,
          status: preview.status,
          candidateTitle: preview.candidateTitle,
          candidateMarkdown: preview.candidateMarkdown,
          sourceTranscriptRevision: preview.sourceTranscriptRevision,
          provider: preview.provider,
          model: preview.model,
          suggestedSessionTitle: preview.suggestedSessionTitle,
          candidateActionItems: (preview.candidateActionItems ?? []) as Array<{
            text: string;
            dueDate?: string;
          }>,
        },
      };
    },
  );

  // Accept: atomically replace the current note and close the candidate.
  app.post(
    '/api/sessions/:id/note-preview/:previewId/accept',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id, previewId } = request.params as { id: string; previewId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(
        request.body ?? {},
        z.object({
          confirmStale: z.boolean().optional(),
          expectedNoteVersion: z.number().int().min(1).optional(),
        }),
      );
      await assertOwnedSession(deps.db, id, workspaceId);

      const result = await deps.db.transaction(async (tx) => {
        const previewRows = await tx
          .select()
          .from(notePreviews)
          .where(and(eq(notePreviews.id, previewId), eq(notePreviews.voiceSessionId, id)))
          .limit(1)
          .for('update');
        const preview = previewRows[0];
        if (!preview) throw new AppError(ErrorCode.NotFound, 'Preview not found.');
        if (preview.status !== 'ready') {
          throw new AppError(
            ErrorCode.Conflict,
            'This preview is not ready for acceptance.',
            { reason: 'preview_not_ready', status: preview.status },
          );
        }

        // Transcript moved on during generation: stale candidate needs explicit
        // confirmation, otherwise refuse.
        const transcriptRows = await tx
          .select({ revision: transcripts.revision })
          .from(transcripts)
          .where(eq(transcripts.voiceSessionId, id))
          .limit(1);
        const currentRevision = transcriptRows[0]?.revision ?? 0;
        const stale =
          preview.sourceTranscriptRevision !== null &&
          preview.sourceTranscriptRevision < currentRevision;
        if (stale && !input.confirmStale) {
          throw new AppError(
            ErrorCode.Conflict,
            'The transcript changed after this preview was generated. Confirm to accept anyway.',
            { reason: 'stale_preview', sourceRevision: preview.sourceTranscriptRevision, currentRevision },
          );
        }

        const blocks = (preview.candidateBlocks ?? []) as Array<{ type: 'heading' | 'paragraph' | 'bullet'; text: string; level?: number }>;
        const projections = projectNote(blocks);

        // Optimistic concurrency on the current note.
        const noteRows = await tx
          .select({ id: notes.id, version: notes.version, title: notes.title })
          .from(notes)
          .where(and(eq(notes.voiceSessionId, id), eq(notes.workspaceId, workspaceId)))
          .limit(1)
          .for('update');
        const existing = noteRows[0];
        if (existing && input.expectedNoteVersion !== undefined && existing.version !== input.expectedNoteVersion) {
          throw new AppError(
            ErrorCode.Conflict,
            'The note changed. Reload to compare again.',
            { reason: 'note_version_conflict', currentVersion: existing.version },
          );
        }

        const candidateItems = (preview.candidateActionItems ?? []) as Array<{
          text: string;
          dueDate?: string;
        }>;
        if (existing) {
          await tx
            .update(notes)
            .set({
              title: preview.candidateTitle ?? existing.title,
              blocks,
              markdown: projections.markdown,
              plaintext: projections.plaintext,
              generatedFromTranscriptRevision: preview.sourceTranscriptRevision,
              provider: preview.provider,
              model: preview.model,
              version: existing.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(notes.id, existing.id));
        } else {
          await tx.insert(notes).values({
            id: newId(),
            voiceSessionId: id,
            workspaceId,
            title: preview.candidateTitle ?? 'Note',
            blocks,
            markdown: projections.markdown,
            plaintext: projections.plaintext,
            generatedFromTranscriptRevision: preview.sourceTranscriptRevision,
            provider: preview.provider,
            model: preview.model,
          });
        }

        // Action items travel with the note: the candidate set replaces the
        // current set inside the same transaction. Completion state survives
        // for items whose text is unchanged.
        const existingItems = await tx
          .select({ id: actionItems.id, text: actionItems.text, completedAt: actionItems.completedAt })
          .from(actionItems)
          .where(eq(actionItems.voiceSessionId, id));
        const existingByText = new Map(existingItems.map((item) => [item.text, item]));
        await tx.delete(actionItems).where(eq(actionItems.voiceSessionId, id));
        if (candidateItems.length > 0) {
          await tx.insert(actionItems).values(
            candidateItems.map((item, index) => {
              const prior = existingByText.get(item.text);
              return {
                id: newId(),
                voiceSessionId: id,
                workspaceId,
                text: item.text,
                sortOrder: index,
                dueDate: item.dueDate ?? '',
                completedAt: prior?.completedAt ?? null,
              };
            }),
          );
        }

        // Model title suggestion: only applies when the user never edited it.
        if (preview.suggestedSessionTitle) {
          await tx
            .update(voiceSessions)
            .set({ title: preview.suggestedSessionTitle, updatedAt: new Date() })
            .where(
              and(
                eq(voiceSessions.id, id),
                sql`${voiceSessions.titleEditedAt} is null`,
              ),
            );
        }

        await tx
          .update(notePreviews)
          .set({ status: 'accepted', processedAt: new Date() })
          .where(eq(notePreviews.id, preview.id));

        const updatedNote = await tx
          .select({ title: notes.title, version: notes.version, id: notes.id })
          .from(notes)
          .where(eq(notes.voiceSessionId, id))
          .limit(1);
        return { note: updatedNote[0], stale: stale && input.confirmStale === true };
      });

      return {
        accepted: true,
        staleAccepted: result.stale,
        note: result.note,
      };
    },
  );

  // Reject: closes the candidate; the current note is untouched.
  app.post(
    '/api/sessions/:id/note-preview/:previewId/reject',
    { preHandler: app.requireAuth },
    async (request) => {
      const { id, previewId } = request.params as { id: string; previewId: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      await assertOwnedSession(deps.db, id, workspaceId);
      const updated = await deps.db
        .update(notePreviews)
        .set({ status: 'rejected', processedAt: new Date() })
        .where(
          and(
            eq(notePreviews.id, previewId),
            eq(notePreviews.voiceSessionId, id),
            eq(notePreviews.status, 'ready'),
          ),
        )
        .returning({ id: notePreviews.id });
      if (updated.length === 0) {
        throw new AppError(ErrorCode.Conflict, 'No ready preview to reject.');
      }
      return { rejected: true };
    },
  );
}
