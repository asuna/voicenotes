import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  AppError,
  ErrorCode,
  deriveSessionStatusV2,
  newId,
  type StageStatus,
} from '@voicenotes/domain';
import {
  notes,
  processingStages,
  recordings,
  speakers,
  tags,
  transcriptSegments,
  transcripts,
  voiceSessionSearch,
  voiceSessionTags,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

/**
 * Search projection maintenance. Content tables are authoritative; this
 * projection is a derived cache that can be fully rebuilt.
 */
export async function reindexSession(db: Db, voiceSessionId: string, workspaceId: string): Promise<void> {
  const sessionRows = await db
    .select({ title: voiceSessions.title })
    .from(voiceSessions)
    .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)))
    .limit(1);
  if (!sessionRows[0]) return;

  const transcriptRows = await db
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(eq(transcripts.voiceSessionId, voiceSessionId))
    .limit(1);
  let transcriptText = '';
  if (transcriptRows[0]) {
    const segments = await db
      .select({ text: transcriptSegments.text })
      .from(transcriptSegments)
      .where(eq(transcriptSegments.transcriptId, transcriptRows[0].id))
      .orderBy(transcriptSegments.seq);
    transcriptText = segments.map((segment) => segment.text).join(' ');
  }

  const noteRows = await db
    .select({ plaintext: notes.plaintext })
    .from(notes)
    .where(eq(notes.voiceSessionId, voiceSessionId))
    .limit(1);
  const noteText = noteRows[0]?.plaintext ?? '';

  const searchText = `${sessionRows[0].title}\n${transcriptText}\n${noteText}`.toLowerCase();
  await db
    .insert(voiceSessionSearch)
    .values({
      voiceSessionId,
      workspaceId,
      title: sessionRows[0].title,
      transcriptText,
      noteText,
      searchText,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: voiceSessionSearch.voiceSessionId,
      set: {
        title: sessionRows[0].title,
        transcriptText,
        noteText,
        searchText,
        updatedAt: new Date(),
      },
    });
}

const TagCreateSchema = z.object({ name: z.string().trim().min(1).max(60) });
const SessionTagsSchema = z.object({ tagIds: z.array(z.string().uuid()).max(50) });
const SearchSchema = z.object({
  q: z.string().trim().max(200).optional(),
  tagId: z.string().uuid().optional(),
  status: z.enum(['all', 'completed', 'failed', 'processing']).optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

/** Excluded from normal listing/search: recycle-bin and purged sessions. */
function aliveCondition() {
  return sql`${voiceSessions.deletedAt} is null`;
}

export function registerDiscoveryRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  // Search + filter sessions.
  app.get('/api/sessions', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const query = SearchSchema.parse(request.query ?? {});

    const conditions = [eq(voiceSessions.workspaceId, workspaceId), aliveCondition()];

    if (query.q) {
      const pattern = `%${query.q.toLowerCase()}%`;
      const matching = await db
        .select({ voiceSessionId: voiceSessionSearch.voiceSessionId })
        .from(voiceSessionSearch)
        .where(
          and(
            eq(voiceSessionSearch.workspaceId, workspaceId),
            or(
              ilike(voiceSessionSearch.title, pattern),
              ilike(voiceSessionSearch.searchText, pattern),
            ),
          ),
        );
      const ids = matching.map((row) => row.voiceSessionId);
      // Title matches still surface even if the projection lags.
      conditions.push(
        or(
          ids.length > 0 ? inArray(voiceSessions.id, ids) : sql`false`,
          ilike(voiceSessions.title, pattern),
        )!,
      );
    }
    if (query.tagId) {
      const tagged = await db
        .select({ voiceSessionId: voiceSessionTags.voiceSessionId })
        .from(voiceSessionTags)
        .where(eq(voiceSessionTags.tagId, query.tagId));
      const ids = tagged.map((row) => row.voiceSessionId);
      conditions.push(ids.length > 0 ? inArray(voiceSessions.id, ids) : sql`false`);
    }
    if (query.dateFrom) {
      conditions.push(sql`${voiceSessions.createdAt} >= ${query.dateFrom}`);
    }
    if (query.dateTo) {
      conditions.push(sql`${voiceSessions.createdAt} < (${query.dateTo}::date + interval '1 day')`);
    }

    // Both stages + transcript presence feed the derived status: the
    // transcription-only join used to hardcode summary:null, showing
    // 'completed' while a note was queued/failed, and had no transcript
    // signal for the failed-retranscribe case.
    const summaryStage = alias(processingStages, 'summary_stage');
    const rows = await db
      .select({
        id: voiceSessions.id,
        title: voiceSessions.title,
        createdAt: voiceSessions.createdAt,
        durationMs: recordings.durationMs,
        mediaFormat: recordings.mediaFormat,
        sizeBytes: recordings.sizeBytes,
        transcriptionStatus: processingStages.status,
        transcriptionStage: processingStages.stage,
        summaryStatus: summaryStage.status,
        transcriptId: transcripts.id,
      })
      .from(voiceSessions)
      .innerJoin(recordings, eq(recordings.voiceSessionId, voiceSessions.id))
      .leftJoin(
        processingStages,
        and(
          eq(processingStages.voiceSessionId, voiceSessions.id),
          eq(processingStages.stage, 'transcription'),
          eq(processingStages.purpose, 'current'),
        ),
      )
      .leftJoin(
        summaryStage,
        and(
          eq(summaryStage.voiceSessionId, voiceSessions.id),
          eq(summaryStage.stage, 'summary'),
          eq(summaryStage.purpose, 'current'),
        ),
      )
      .leftJoin(transcripts, eq(transcripts.voiceSessionId, voiceSessions.id))
      .where(and(...conditions))
      .orderBy(desc(voiceSessions.createdAt))
      .limit(200);

    // Enrich with speaker names and tag names for list rendering (avatar
    // stacks, tag chips). Two workspace-scoped IN queries for the whole page.
    const sessionIds = rows.map((row) => row.id);
    const speakerRows =
      sessionIds.length > 0
        ? await db
            .select({
              voiceSessionId: speakers.voiceSessionId,
              displayName: speakers.displayName,
              providerLabel: speakers.providerLabel,
              sortOrder: speakers.sortOrder,
            })
            .from(speakers)
            .where(inArray(speakers.voiceSessionId, sessionIds))
            .orderBy(speakers.sortOrder)
        : [];
    const tagRows =
      sessionIds.length > 0
        ? await db
            .select({ voiceSessionId: voiceSessionTags.voiceSessionId, name: tags.name })
            .from(voiceSessionTags)
            .innerJoin(tags, eq(tags.id, voiceSessionTags.tagId))
            .where(inArray(voiceSessionTags.voiceSessionId, sessionIds))
            .orderBy(tags.name)
        : [];
    const speakersBy = new Map<string, string[]>();
    for (const row of speakerRows) {
      const list = speakersBy.get(row.voiceSessionId) ?? [];
      const name = row.displayName ?? row.providerLabel;
      if (!list.includes(name)) list.push(name);
      speakersBy.set(row.voiceSessionId, list);
    }
    const tagsBy = new Map<string, string[]>();
    for (const row of tagRows) {
      const list = tagsBy.get(row.voiceSessionId) ?? [];
      if (!list.includes(row.name)) list.push(row.name);
      tagsBy.set(row.voiceSessionId, list);
    }

    return {
      sessions: rows.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        durationMs: row.durationMs,
        mediaFormat: row.mediaFormat,
        sizeBytes: row.sizeBytes,
        status: deriveSessionStatusV2({
          transcription: row.transcriptionStage
            ? { status: row.transcriptionStatus as StageStatus }
            : null,
          summary: row.summaryStatus ? { status: row.summaryStatus as StageStatus } : null,
          hasTranscript: row.transcriptId !== null,
        }),
        speakers: speakersBy.get(row.id) ?? [],
        tags: tagsBy.get(row.id) ?? [],
      })),
    };
  });

  // Tag CRUD + assignment.
  app.get('/api/tags', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({ id: tags.id, name: tags.name })
      .from(tags)
      .where(eq(tags.workspaceId, workspaceId))
      .orderBy(tags.name);
    return { tags: rows };
  });

  app.post('/api/tags', { preHandler: app.requireAuth }, async (request, reply) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, TagCreateSchema);
    const inserted = await db
      .insert(tags)
      .values({ id: newId(), workspaceId, name: input.name })
      .onConflictDoNothing()
      .returning({ id: tags.id, name: tags.name });
    const created = inserted[0];
    if (!created) {
      throw new AppError(ErrorCode.Conflict, 'A tag with this name already exists.');
    }
    await recordAudit(db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'tag.create',
      resourceKind: 'tag',
      resourceId: created.id,
      summary: created.name,
    });
    return reply.code(201).send({ tag: created });
  });

  app.patch('/api/tags/:tagId', { preHandler: app.requireAuth }, async (request, reply) => {
    const { tagId } = request.params as { tagId: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, TagCreateSchema);
    const updated = await db
      .update(tags)
      .set({ name: input.name })
      .where(and(eq(tags.id, tagId), eq(tags.workspaceId, workspaceId)))
      .returning({ id: tags.id, name: tags.name });
    const renamed = updated[0];
    if (!renamed) throw new AppError(ErrorCode.NotFound, 'Tag not found.');
    await recordAudit(db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'tag.update',
      resourceKind: 'tag',
      resourceId: renamed.id,
      summary: renamed.name,
    });
    return { tag: renamed };
  });

  app.delete('/api/tags/:tagId', { preHandler: app.requireAuth }, async (request) => {
    const { tagId } = request.params as { tagId: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const deleted = await db
      .delete(tags)
      .where(and(eq(tags.id, tagId), eq(tags.workspaceId, workspaceId)))
      .returning({ id: tags.id });
    if (deleted.length > 0) {
      await recordAudit(db, {
        workspaceId,
        actorUserId: request.currentUser!.id,
        action: 'tag.delete',
        resourceKind: 'tag',
        resourceId: tagId,
      });
    }
    return { deleted: deleted.length > 0 };
  });

  app.put('/api/sessions/:id/tags', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, SessionTagsSchema);

    const owned = await db
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, workspaceId)))
      .limit(1);
    if (!owned[0]) throw new AppError(ErrorCode.NotFound, 'Voice session not found.');

    // Cross-workspace assignment is structurally refused: tags are validated
    // against the caller's workspace before linking.
    const validTags = input.tagIds.length
      ? await db
          .select({ id: tags.id })
          .from(tags)
          .where(and(eq(tags.workspaceId, workspaceId), inArray(tags.id, input.tagIds)))
      : [];
    if (validTags.length !== input.tagIds.length) {
      throw new AppError(ErrorCode.ValidationError, 'All tags must belong to your workspace.');
    }

    await db.transaction(async (tx) => {
      await tx.delete(voiceSessionTags).where(eq(voiceSessionTags.voiceSessionId, id));
      if (validTags.length > 0) {
        await tx.insert(voiceSessionTags).values(
          validTags.map((tag) => ({
            id: newId(),
            voiceSessionId: id,
            tagId: tag.id,
          })),
        );
      }
    });
    return { tagIds: validTags.map((tag) => tag.id) };
  });

  app.get('/api/sessions/:id/tags', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({ id: tags.id, name: tags.name })
      .from(voiceSessionTags)
      .innerJoin(tags, eq(tags.id, voiceSessionTags.tagId))
      .where(
        and(
          eq(voiceSessionTags.voiceSessionId, id),
          eq(tags.workspaceId, workspaceId),
        ),
      );
    return { tags: rows };
  });

  // Projection rebuild: regenerates every row for the workspace.
  app.post('/api/settings/rebuild-search', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    if (!request.currentUser!.isSystemAdmin) {
      throw new AppError(ErrorCode.Forbidden, 'Rebuilding search requires the System Administrator.');
    }
    const sessions = await db
      .select({ id: voiceSessions.id })
      .from(voiceSessions)
      .where(and(eq(voiceSessions.workspaceId, workspaceId), aliveCondition()));
    for (const session of sessions) {
      await reindexSession(db, session.id, workspaceId);
    }
    return { reindexed: sessions.length };
  });
}

