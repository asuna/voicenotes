import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { AppError, EmailSchema, ErrorCode, type MembershipRole } from '@voicenotes/domain';
import { voiceSessions, workspaceMemberships, workspaceSettings, workspaces, type Db } from '@voicenotes/db';
import { parseBody } from '../../lib/parse.js';
import type { AppDeps } from '../../app-deps.js';
import { recordAudit } from '../../lib/audit.js';
import {
  addWorkspaceMember,
  changeWorkspaceMemberRole,
  createTeamWorkspace,
  listUserWorkspaces,
  listWorkspaceMembers,
  moveVoiceSessionBetweenWorkspaces,
  removeWorkspaceMember,
  renameWorkspace,
  searchDirectoryUsers,
} from './workspace.service.js';

const WorkspaceNameSchema = z.string().trim().min(1).max(80);
const CreateWorkspaceSchema = z.object({ name: WorkspaceNameSchema });
const RenameWorkspaceSchema = z.object({ name: WorkspaceNameSchema });
const AddMemberSchema = z.object({
  email: EmailSchema,
  role: z.enum(['admin', 'member']).default('member'),
});
const ChangeRoleSchema = z.object({ role: z.enum(['owner', 'admin', 'member']) });
const IdParamsSchema = z.object({ id: z.string().uuid() });
const MemberParamsSchema = z.object({ id: z.string().uuid(), userId: z.string().uuid() });
const MemberSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});
const MoveSessionSchema = z.object({ targetWorkspaceId: z.string().uuid() });
const HotwordsSchema = z.object({ hotwords: z.string().max(4000) });

function parseQuery<T>(query: unknown, schema: z.ZodType<T>): T {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw new AppError(ErrorCode.ValidationError, 'Request validation failed.');
  }
  return result.data;
}

function parseParams<T>(params: unknown, schema: z.ZodType<T>): T {
  const result = schema.safeParse(params);
  if (!result.success) {
    throw new AppError(ErrorCode.NotFound, 'Not found.');
  }
  return result.data;
}

/**
 * Loads the actor's membership in a *specific* workspace — not the active
 * request context, which may point at a different workspace.
 */
async function requireMembership(
  db: Db,
  userId: string,
  workspaceId: string,
): Promise<{ workspaceId: string; name: string; kind: 'personal' | 'team'; role: MembershipRole }> {
  const rows = await db
    .select({
      workspaceId: workspaces.id,
      name: workspaces.name,
      kind: workspaces.kind,
      role: workspaceMemberships.role,
    })
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMemberships.workspaceId))
    .where(and(eq(workspaceMemberships.workspaceId, workspaceId), eq(workspaceMemberships.userId, userId)))
    .limit(1);
  if (!rows[0]) {
    throw new AppError(ErrorCode.NotFound, 'Workspace not found.');
  }
  return rows[0];
}

export function registerWorkspaceRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  // Workspace hotwords: newline-separated terms biased into transcription
  // providers that support vocabulary prompting. Members read; admins/owners
  // write.
  app.get('/api/workspace/hotwords', { preHandler: app.requireAuth }, async (request) => {
    const workspaceId = request.workspaceContext!.workspaceId;
    const rows = await db
      .select({ hotwords: workspaceSettings.hotwords })
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .limit(1);
    return { hotwords: rows[0]?.hotwords ?? '' };
  });

  app.put('/api/workspace/hotwords', { preHandler: app.requireAuth }, async (request) => {
    const ctx = request.workspaceContext!;
    if (ctx.role !== 'owner' && ctx.role !== 'admin') {
      throw new AppError(ErrorCode.Forbidden, 'Workspace admin or owner required.');
    }
    const input = parseBody(request.body, HotwordsSchema);
    const normalized = input.hotwords
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 200)
      .join('\n');
    await db
      .insert(workspaceSettings)
      .values({ workspaceId: ctx.workspaceId, hotwords: normalized, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: { hotwords: normalized, updatedAt: new Date() },
      });
    await recordAudit(db, {
      workspaceId: ctx.workspaceId,
      actorUserId: request.currentUser!.id,
      action: 'workspace.hotwords',
      resourceKind: 'workspace',
      resourceId: ctx.workspaceId,
      summary: `${normalized ? normalized.split('\n').length : 0} terms`,
    });
    return { hotwords: normalized };
  });

  // Create a Team Workspace; the creator becomes its owner.
  app.post('/api/workspaces', { preHandler: app.requireAuth }, async (request, reply) => {
    const user = request.currentUser!;
    const input = parseBody(request.body, CreateWorkspaceSchema);
    const { workspaceId } = await createTeamWorkspace(db, { userId: user.id, name: input.name });
    await recordAudit(db, {
      workspaceId,
      actorUserId: user.id,
      action: 'workspace.create',
      resourceKind: 'workspace',
      resourceId: workspaceId,
      summary: `name=${input.name}`,
    });
    reply.code(201);
    return { id: workspaceId, name: input.name, kind: 'team', role: 'owner', memberCount: 1 };
  });

  app.get('/api/workspaces', { preHandler: app.requireAuth }, async (request) => {
    const rows = await listUserWorkspaces(db, request.currentUser!.id);
    return {
      workspaces: rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        role: row.role,
        memberCount: row.memberCount,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });

  app.get('/api/workspaces/:id', { preHandler: app.requireAuth }, async (request) => {
    const { id } = parseParams(request.params, IdParamsSchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    const members = await listWorkspaceMembers(db, id);
    return { workspace: membership, members };
  });

  app.patch('/api/workspaces/:id', { preHandler: app.requireAuth }, async (request) => {
    const { id } = parseParams(request.params, IdParamsSchema);
    const input = parseBody(request.body, RenameWorkspaceSchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    const renamed = await renameWorkspace(db, {
      actorRole: membership.role,
      workspaceId: id,
      name: input.name,
      actorUserId: request.currentUser!.id,
    });
    await recordAudit(db, {
      workspaceId: id,
      actorUserId: request.currentUser!.id,
      action: 'workspace.rename',
      resourceKind: 'workspace',
      resourceId: id,
      summary: `name=${renamed.name}`,
    });
    return { id, name: renamed.name };
  });

  // Add a registered user to a Team Workspace by email (admin/owner).
  app.post('/api/workspaces/:id/members', { preHandler: app.requireAuth }, async (request, reply) => {
    const { id } = parseParams(request.params, IdParamsSchema);
    const input = parseBody(request.body, AddMemberSchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    const member = await addWorkspaceMember(db, {
      actorRole: membership.role,
      workspaceKind: membership.kind,
      workspaceId: id,
      email: input.email,
      role: input.role,
    });
    await recordAudit(db, {
      workspaceId: id,
      actorUserId: request.currentUser!.id,
      action: 'workspace.member.add',
      resourceKind: 'membership',
      resourceId: member.userId,
      summary: `email=${member.email} role=${member.role}`,
    });
    reply.code(201);
    return { member };
  });

  // Directory search serving the add-member combobox (admin/owner only).
  app.get('/api/workspaces/:id/members/search', { preHandler: app.requireAuth }, async (request) => {
    const { id } = parseParams(request.params, IdParamsSchema);
    const input = parseQuery(request.query, MemberSearchQuerySchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    const results = await searchDirectoryUsers(db, {
      actorRole: membership.role,
      workspaceId: id,
      query: input.q,
      limit: input.limit,
    });
    return { users: results };
  });
  // Role change; role=owner performs the ownership transfer (owner only).
  app.patch('/api/workspaces/:id/members/:userId', { preHandler: app.requireAuth }, async (request) => {
    const { id, userId } = parseParams(request.params, MemberParamsSchema);
    const input = parseBody(request.body, ChangeRoleSchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    await changeWorkspaceMemberRole(db, {
      actorRole: membership.role,
      actorUserId: request.currentUser!.id,
      workspaceId: id,
      targetUserId: userId,
      role: input.role,
    });
    await recordAudit(db, {
      workspaceId: id,
      actorUserId: request.currentUser!.id,
      action: 'workspace.member.role_change',
      resourceKind: 'membership',
      resourceId: userId,
      summary: `role=${input.role}`,
    });
    return { userId, role: input.role };
  });

  // Remove a member; removing yourself is leaving the workspace.
  app.delete('/api/workspaces/:id/members/:userId', { preHandler: app.requireAuth }, async (request) => {
    const { id, userId } = parseParams(request.params, MemberParamsSchema);
    const membership = await requireMembership(db, request.currentUser!.id, id);
    await removeWorkspaceMember(db, {
      actorRole: membership.role,
      actorUserId: request.currentUser!.id,
      workspaceId: id,
      targetUserId: userId,
    });
    await recordAudit(db, {
      workspaceId: id,
      actorUserId: request.currentUser!.id,
      action: 'workspace.member.remove',
      resourceKind: 'membership',
      resourceId: userId,
      summary: userId === request.currentUser!.id ? 'left workspace' : undefined,
    });
    return { ok: true };
  });
  // Move a Voice Session into another workspace the actor belongs to. The
  // source is the active request workspace; the actor must have created the
  // session or hold admin/owner there.
  app.post('/api/sessions/:id/move', { preHandler: app.requireAuth }, async (request) => {
    const { id } = parseParams(request.params, IdParamsSchema);
    const input = parseBody(request.body, MoveSessionSchema);
    const ctx = request.workspaceContext!;
    const actor = request.currentUser!;

    const sessionRows = await db
      .select({ createdBy: voiceSessions.createdBy })
      .from(voiceSessions)
      .where(and(eq(voiceSessions.id, id), eq(voiceSessions.workspaceId, ctx.workspaceId)))
      .limit(1);
    const session = sessionRows[0];
    if (!session) {
      throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
    }
    const canMoveOut =
      session.createdBy === actor.id || ctx.role === 'owner' || ctx.role === 'admin';
    if (!canMoveOut) {
      throw new AppError(
        ErrorCode.Forbidden,
        'Only the session creator or a workspace admin can move this session.',
      );
    }
    const result = await moveVoiceSessionBetweenWorkspaces(db, {
      voiceSessionId: id,
      sourceWorkspaceId: ctx.workspaceId,
      targetWorkspaceId: input.targetWorkspaceId,
      actorUserId: actor.id,
    });
    await recordAudit(db, {
      workspaceId: result.sourceWorkspaceId,
      actorUserId: actor.id,
      action: 'voice_session.move_out',
      resourceKind: 'voice_session',
      resourceId: id,
      summary: `target_workspace=${result.targetWorkspaceId}`,
    });
    await recordAudit(db, {
      workspaceId: result.targetWorkspaceId,
      actorUserId: actor.id,
      action: 'voice_session.move_in',
      resourceKind: 'voice_session',
      resourceId: id,
      summary: `source_workspace=${result.sourceWorkspaceId}`,
    });
    return { ok: true, workspaceId: result.targetWorkspaceId };
  });
}
