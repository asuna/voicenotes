import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorCode } from '@voicenotes/domain';
import { actionItems, voiceSessions, type Db } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';

const CreateSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  assigneeName: z.string().trim().max(80).optional(),
});

const UpdateSchema = z.object({
  text: z.string().trim().min(1).max(2000).optional(),
  dueDate: z
    .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')])
    .optional(),
  assigneeName: z.string().trim().max(80).optional(),
  completed: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
  expectedVersion: z.number().int().min(1),
});

const ItemParamsSchema = z.object({ itemId: z.string().uuid() });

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
 * Action Item CRUD. Completing/reopening stamps completedAt; edits CAS on the
 * item version so concurrent edits conflict instead of overwriting.
 */
export function registerActionItemRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/action-items', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const query = request.query as { completed?: string; dueBefore?: string; voiceSessionId?: string };
    const conditions = [eq(actionItems.workspaceId, workspaceId)];
    if (query.completed === 'false') conditions.push(isNull(actionItems.completedAt));
    if (query.completed === 'true') conditions.push(sql`${actionItems.completedAt} is not null`);
    if (query.dueBefore) conditions.push(sql`${actionItems.dueDate} <> '' and ${actionItems.dueDate} <= ${query.dueBefore}`);
    if (query.voiceSessionId) conditions.push(eq(actionItems.voiceSessionId, query.voiceSessionId));

    const rows = await deps.db
      .select({
        id: actionItems.id,
        voiceSessionId: actionItems.voiceSessionId,
        text: actionItems.text,
        sortOrder: actionItems.sortOrder,
        dueDate: actionItems.dueDate,
        completedAt: actionItems.completedAt,
        assigneeName: actionItems.assigneeName,
        version: actionItems.version,
        sessionTitle: voiceSessions.title,
      })
      .from(actionItems)
      .innerJoin(voiceSessions, eq(voiceSessions.id, actionItems.voiceSessionId))
      .where(and(...conditions))
      .orderBy(asc(actionItems.dueDate), asc(actionItems.sortOrder))
      .limit(500);
    return {
      items: rows.map((row) => ({
        ...row,
        completed: row.completedAt !== null,
        completedAt: row.completedAt?.toISOString() ?? null,
      })),
    };
  });

  app.post(
    '/api/sessions/:id/action-items',
    { preHandler: app.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const workspaceId = request.workspaceContext!.workspaceId;
      const input = parseBody(request.body, CreateSchema);
      await assertOwnedSession(deps.db, id, workspaceId);

      const maxOrder = await deps.db
        .select({ max: sql<number>`coalesce(max(${actionItems.sortOrder}), -1)` })
        .from(actionItems)
        .where(eq(actionItems.voiceSessionId, id));

      const inserted = await deps.db
        .insert(actionItems)
        .values({
          id: crypto.randomUUID(),
          voiceSessionId: id,
          workspaceId,
          text: input.text,
          sortOrder: (maxOrder[0]?.max ?? -1) + 1,
          dueDate: input.dueDate ?? '',
          assigneeName: input.assigneeName ?? null,
        })
        .returning();
      return reply.code(201).send({ item: { ...inserted[0], completed: false } });
    },
  );

  app.patch('/api/action-items/:itemId', { preHandler: app.requireAuth }, async (request, reply) => {
    const { itemId } = request.params as { itemId: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const input = parseBody(request.body, UpdateSchema);

    const updated = await deps.db
      .update(actionItems)
      .set({
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
        ...(input.assigneeName !== undefined ? { assigneeName: input.assigneeName } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.completed !== undefined
          ? { completedAt: input.completed ? new Date() : null }
          : {}),
        version: sql`${actionItems.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(actionItems.id, itemId),
          eq(actionItems.workspaceId, workspaceId),
          eq(actionItems.version, input.expectedVersion),
        ),
      )
      .returning();
    if (updated.length === 0) {
      throw new AppError(ErrorCode.Conflict, 'The action item changed. Reload and reapply.', {
        reason: 'version_conflict',
      });
    }
    return { item: { ...updated[0], completed: updated[0]!.completedAt !== null } };
  });

  app.delete('/api/action-items/:itemId', { preHandler: app.requireAuth }, async (request) => {
    const { itemId } = request.params as { itemId: string };
    const workspaceId = request.workspaceContext!.workspaceId;
    const deleted = await deps.db
      .delete(actionItems)
      .where(and(eq(actionItems.id, itemId), eq(actionItems.workspaceId, workspaceId)))
      .returning({ id: actionItems.id });
    return { deleted: deleted.length > 0 };
  });
}
