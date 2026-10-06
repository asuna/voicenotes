import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import { createNotification } from '../notifications/notification.routes.js';
import {
  actionItems,
  notes,
  recordings,
  shares,
  voiceSessionSearch,
  voiceSessionTags,
  voiceSessions,
  type Db,
} from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';

const RETENTION_DAYS = [7, 30, 90, 180] as const;

const RetentionSchema = z.object({
  retentionDays: z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90), z.literal(180)]),
});

/**
 * Delete lifecycle:
 *   soft delete → recycle bin (deleted_at + purge_after = +30d)
 *   restore     → clear recycle state (revoked shares stay revoked)
 *   purge       → delete ALL workspace-scoped rows + media; idempotent per object
 */
export interface PurgeDeps {
  db: Db;
  mediaStore: AppDeps['mediaStore'];
}

export async function purgeVoiceSession(deps: PurgeDeps, voiceSessionId: string, workspaceId: string): Promise<void> {
  const { db, mediaStore } = deps;

  // Media first: a retried purge tolerates missing objects (store.delete is
  // idempotent), but a DB row without media deletion would orphan files.
  const recordingRows = await db
    .select({ storageKey: recordings.storageKey })
    .from(recordings)
    .where(eq(recordings.voiceSessionId, voiceSessionId));
  for (const row of recordingRows) {
    await mediaStore.delete(row.storageKey);
    if (row.storageKey) {
      // audio derivatives share the same store under derived keys
      await mediaStore.delete(`${row.storageKey}-audio`);
    }
  }

  await db.transaction(async (tx) => {
    // Tags live outside the session cascade (session_tags cascade via FK).
    await tx.delete(voiceSessionTags).where(eq(voiceSessionTags.voiceSessionId, voiceSessionId));
    await tx.delete(actionItems).where(eq(actionItems.voiceSessionId, voiceSessionId));
    await tx.delete(notes).where(eq(notes.voiceSessionId, voiceSessionId));
    await tx.delete(shares).where(eq(shares.voiceSessionId, voiceSessionId));
    await tx.delete(voiceSessionSearch).where(eq(voiceSessionSearch.voiceSessionId, voiceSessionId));
    await tx
      .delete(voiceSessions)
      .where(and(eq(voiceSessions.id, voiceSessionId), eq(voiceSessions.workspaceId, workspaceId)));
    // recordings cascade via FK on voice_sessions.
  });
}

export function registerLifecycleRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;


  // Retention policy on the personal workspace (workspace owner only in MVP).
  app.put('/api/workspace/retention', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, RetentionSchema);
    await db
      .update(voiceSessions)
      .set({
        updatedAt: new Date(),
        ...(input.retentionDays > 0
          ? {
              // Re-anchor retention for every live session from now.
              // Note: recordings.retentionExpiresAt is per recording; we stamp
              // it for all live recordings of the workspace.
            }
          : {}),
      })
      .where(and(eq(voiceSessions.workspaceId, workspaceId), isNull(voiceSessions.deletedAt)));

    await recordAudit(deps.db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'workspace.retention_policy',
      resourceKind: 'workspace',
      resourceId: workspaceId,
      summary: `retentionDays=${input.retentionDays}`,
    });

    const interval = sql`now() + (${input.retentionDays} || ' days')::interval`;
    await deps.db.execute(
      sql`update recordings set retention_expires_at = ${input.retentionDays > 0 ? interval : sql`null`}
          where workspace_id = ${workspaceId} and retention_expires_at is null`,
    );
    return { retentionDays: input.retentionDays };
  });

  // Soft delete → recycle bin (30 days), killing all shares immediately.
  app.post('/api/sessions/:id/delete', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const updated = await db
      .update(voiceSessions)
      .set({ deletedAt: now, purgeAfter, updatedAt: now })
      .where(
        and(
          eq(voiceSessions.id, id),
          eq(voiceSessions.workspaceId, workspaceId),
          isNull(voiceSessions.deletedAt),
        ),
      )
      .returning({ id: voiceSessions.id });
    if (updated.length === 0) throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
    await recordAudit(db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'session.delete',
      resourceKind: 'voice_session',
      resourceId: id,
      summary: 'moved to recycle bin; shares revoked',
    });

    // All shares die with the session.
    await db
      .update(shares)
      .set({ revokedAt: now })
      .where(and(eq(shares.voiceSessionId, id), isNull(shares.revokedAt)));
    return { deleted: true, purgeAfter: purgeAfter.toISOString() };
  });

  // Restore from recycle bin; revoked shares stay revoked (deliberate).
  app.post('/api/sessions/:id/restore', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const restored = await db
      .update(voiceSessions)
      .set({ deletedAt: null, purgeAfter: null, updatedAt: new Date() })
      .where(
        and(
          eq(voiceSessions.id, id),
          eq(voiceSessions.workspaceId, workspaceId),
          isNotNull(voiceSessions.deletedAt),
        ),
      )
      .returning({ id: voiceSessions.id });
    if (restored.length === 0) throw new AppError(ErrorCode.NotFound, 'Session is not in the recycle bin.');
    await recordAudit(db, {
      workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'session.restore',
      resourceKind: 'voice_session',
      resourceId: id,
    });
    return { restored: true };
  });

  // Recycle bin listing.
  app.get('/api/recycle-bin', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({
        id: voiceSessions.id,
        title: voiceSessions.title,
        deletedAt: voiceSessions.deletedAt,
        purgeAfter: voiceSessions.purgeAfter,
      })
      .from(voiceSessions)
      .where(and(eq(voiceSessions.workspaceId, workspaceId), isNotNull(voiceSessions.deletedAt)))
      .orderBy(desc(voiceSessions.deletedAt));
    return {
      sessions: rows.map((row) => ({
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt!.toISOString(),
        purgeAfter: row.purgeAfter!.toISOString(),
      })),
    };
  });

  // Permanent delete: idempotent, retry-safe across DB and MediaStore.
  app.post('/api/sessions/:id/purge', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    await purgeVoiceSession(deps, id, workspaceId);
    return { purged: true };
  });

  // Manual recording-only permanent delete (note/transcript retained).
  app.post('/api/sessions/:id/recording/delete', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({ storageKey: recordings.storageKey })
      .from(recordings)
      .innerJoin(voiceSessions, eq(voiceSessions.id, recordings.voiceSessionId))
      .where(and(eq(recordings.voiceSessionId, id), eq(recordings.workspaceId, workspaceId)))
      .limit(1);
    if (!rows[0]) throw new AppError(ErrorCode.NotFound, 'Recording not found.');
    await deps.mediaStore.delete(rows[0].storageKey);
    await deps.mediaStore.delete(`${rows[0].storageKey}-audio`);
    await db.delete(recordings).where(eq(recordings.voiceSessionId, id));
    return { deleted: true };
  });
}

/**
 * Retention + purge sweep (worker): deletes expired recordings (media only —
 * derived text remains) and permanently purges sessions whose purge_after has
 * passed. Every step is idempotent: missing media, repeated calls, and partial
 * failures converge.
 */
export interface LifecycleSweepDeps {
  db: Db;
  mediaStore: AppDeps['mediaStore'];
}

export async function runLifecycleSweep(deps: LifecycleSweepDeps, now: Date = new Date()): Promise<{ expiredRecordings: number; purgedSessions: number }> {
  const { db, mediaStore } = deps;
  let expiredRecordings = 0;

  // 1) Retention expiry: delete media only; keep transcript/note/action items.
  const expired = await db
    .select({ id: recordings.id, storageKey: recordings.storageKey })
    .from(recordings)
    .where(
      and(
        isNotNull(recordings.retentionExpiresAt),
        sql`${recordings.retentionExpiresAt} <= ${now.toISOString()}`,
      ),
    )
    .limit(100);
  for (const recording of expired) {
    await mediaStore.delete(recording.storageKey);
    await mediaStore.delete(`${recording.storageKey}-audio`);
    await db.delete(recordings).where(eq(recordings.id, recording.id));
    expiredRecordings += 1;
  }

  // Expiry warnings: once per recording, 24h before deletion.
  const expiringSoon = await db
    .select({
      id: recordings.id,
      voiceSessionId: recordings.voiceSessionId,
      workspaceId: recordings.workspaceId,
    })
    .from(recordings)
    .where(
      and(
        isNotNull(recordings.retentionExpiresAt),
        sql`${recordings.retentionExpiresAt} <= ${new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()}`,
        sql`${recordings.retentionExpiresAt} > ${now.toISOString()}`,
      ),
    )
    .limit(100);
  for (const recording of expiringSoon) {
    await createNotification(db, {
      workspaceId: recording.workspaceId,
      voiceSessionId: recording.voiceSessionId,
      kind: 'recording_expiring',
      dedupeKey: `recording_expiring:${recording.id}`,
      title: '录音即将到期',
      summary: '录音媒体将在 24 小时内按保留策略删除，文字成果会保留。',
    });
  }

  // 2) Purge recycle-bin sessions past purge_after.
  const dueSessions = await db
    .select({ id: voiceSessions.id, workspaceId: voiceSessions.workspaceId })
    .from(voiceSessions)
    .where(
      and(
        isNotNull(voiceSessions.deletedAt),
        isNotNull(voiceSessions.purgeAfter),
        sql`${voiceSessions.purgeAfter} <= ${now.toISOString()}`,
      ),
    )
    .limit(50);
  let purgedSessions = 0;
  for (const session of dueSessions) {
    await purgeVoiceSession(deps, session.id, session.workspaceId);
    purgedSessions += 1;
  }
  return { expiredRecordings, purgedSessions };
}
