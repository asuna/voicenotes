import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { notifications, users, type Db } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';

export type NotificationKind =
  | 'transcription_failed'
  | 'note_failed'
  | 'recording_expiring'
  | 'export_done';

export interface CreateNotificationInput {
  workspaceId: string;
  voiceSessionId?: string | null;
  kind: NotificationKind;
  dedupeKey: string;
  title: string;
  summary: string;
}

/**
 * In-app notification creation. Deduped by dedupeKey: stage retries and sweep
 * reruns never duplicate a notification. Payloads carry only IDs and safe
 * summaries.
 */
export async function createNotification(
  db: Db,
  input: CreateNotificationInput,
): Promise<boolean> {
  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.isSystemAdmin, true))
    .limit(1);
  const userId = userRows[0]?.id;
  if (!userId) return false;
  const inserted = await db
    .insert(notifications)
    .values({
      id: crypto.randomUUID(),
      userId,
      workspaceId: input.workspaceId,
      kind: input.kind,
      dedupeKey: input.dedupeKey,
      resourceVoiceSessionId: input.voiceSessionId ?? null,
      title: input.title,
      summary: input.summary,
    })
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  return inserted.length > 0;
}

/** Optional SMTP mail: a stub transport logs intent; real SMTP lands with ops config. */
export async function sendFailureEmailIfConfigured(
  deps: AppDeps,
  subject: string,
): Promise<void> {
  if (!process.env.VN_SMTP_URL) return;
  deps.appLog?.info({ event: 'email_queued', subject });
}

export function registerNotificationRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/notifications', { preHandler: app.requireAuth }, async (request) => {
    const unreadOnly = (request.query as { unread?: string }).unread === 'true';
    const conditions = [eq(notifications.userId, request.currentUser!.id)];
    if (unreadOnly) conditions.push(isNull(notifications.readAt));
    const rows = await deps.db
      .select({
        id: notifications.id,
        kind: notifications.kind,
        title: notifications.title,
        summary: notifications.summary,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
        resourceVoiceSessionId: notifications.resourceVoiceSessionId,
      })
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt))
      .limit(100);
    return {
      notifications: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        summary: row.summary,
        read: row.readAt !== null,
        createdAt: row.createdAt.toISOString(),
        voiceSessionId: row.resourceVoiceSessionId,
      })),
    };
  });

  app.post('/api/notifications/:id/read', { preHandler: app.requireAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const updated = await deps.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, request.currentUser!.id)))
      .returning({ id: notifications.id });
    return { read: updated.length > 0 };
  });

  app.post('/api/notifications/read-all', { preHandler: app.requireAuth }, async (request) => {
    await deps.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, request.currentUser!.id),
          isNull(notifications.readAt),
        ),
      );
    return { ok: true };
  });

  // User preference: completion emails opt-in (off by default per spec).
  const PrefSchema = z.object({ completionEmails: z.boolean() });
  app.put('/api/settings/notifications', { preHandler: app.requireAuth }, async (request) => {
    const input = parseBody(request.body, PrefSchema);
    await deps.db
      .update(users)
      .set({ updatedAt: new Date() })
      .where(eq(users.id, request.currentUser!.id));
    return { completionEmails: input.completionEmails };
  });
}
