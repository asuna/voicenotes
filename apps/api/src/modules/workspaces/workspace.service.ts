import type { Db } from '@voicenotes/db';
import {
  artifactVersions,
  mindMaps,
  imageSummaries,
  notes,
  notePreviews,
  processingStages,
  recordings,
  shares,
  tags,
  transcripts,
  users,
  voiceSessionSearch,
  voiceSessionTags,
  voiceSessions,
  workspaceMemberships,
  workspaces,
} from '@voicenotes/db';
import { and, asc, eq, ilike, ne, or, sql } from 'drizzle-orm';
import {
  AppError,
  ErrorCode,
  newId,
  normalizeEmail,
  type MembershipRole,
  type WorkspaceKind,
} from '@voicenotes/domain';

/** Owner/admin authority over workspace settings and members. */
function assertCanManage(role: MembershipRole): void {
  if (role !== 'owner' && role !== 'admin') {
    throw new AppError(ErrorCode.Forbidden, 'Workspace admin or owner required.');
  }
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  kind: WorkspaceKind;
  role: MembershipRole;
  memberCount: number;
  createdAt: Date;
}

/** All workspaces the user belongs to: Personal first, then oldest Teams. */
export async function listUserWorkspaces(db: Db, userId: string): Promise<WorkspaceSummary[]> {
  const rows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      kind: workspaces.kind,
      role: workspaceMemberships.role,
      createdAt: workspaces.createdAt,
      memberCount:
        sql<number>`(select count(*) from ${workspaceMemberships} m where m.workspace_id = ${workspaces.id})`.mapWith(
          Number,
        ),
    })
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMemberships.workspaceId))
    .where(eq(workspaceMemberships.userId, userId))
    .orderBy(
      sql`case when ${workspaces.kind} = 'personal' then 0 else 1 end`,
      asc(workspaces.createdAt),
    );
  return rows;
}

export interface DirectoryUser {
  userId: string;
  email: string;
  displayName: string;
  /** Already a member of the searched workspace (re-adding is rejected). */
  isMember: boolean;
  /** Account is disabled (cannot sign in; re-adding is rejected). */
  disabled: boolean;
}

/**
 * Instance-wide directory search serving the add-member combobox: EVERY
 * registered user — including existing members and disabled accounts, which
 * are flagged so the UI can annotate them — matched case-insensitively on
 * email or display name. Owner/admin only: it exists to serve member
 * management, so plain members cannot enumerate the instance's users.
 */
export async function searchDirectoryUsers(
  db: Db,
  input: { actorRole: MembershipRole; workspaceId: string; query: string; limit?: number },
): Promise<DirectoryUser[]> {
  assertCanManage(input.actorRole);
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 20);
  // Escape LIKE metacharacters so user input matches literally; drizzle binds
  // the value as a parameter, so this is pattern-escaping, not injection.
  const pattern = `%${input.query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const memberExists = db
    .select({ one: sql`1` })
    .from(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, input.workspaceId),
        eq(workspaceMemberships.userId, users.id),
      ),
    );
  return db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      isMember: sql<boolean>`exists(${memberExists})`,
      disabled: sql<boolean>`(${users.disabledAt} is not null)`,
    })
    .from(users)
    .where(or(ilike(users.email, pattern), ilike(users.displayName, pattern)))
    .orderBy(
      // Members first, then enabled users, then disabled; name within group.
      sql`exists(${memberExists}) desc`,
      sql`(${users.disabledAt} is not null) asc`,
      asc(users.displayName),
      asc(users.email),
    )
    .limit(limit);
}

export async function createTeamWorkspace(
  db: Db,
  input: { userId: string; name: string },
): Promise<{ workspaceId: string }> {
  const now = new Date();
  const workspaceId = newId();
  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id: workspaceId,
      kind: 'team',
      name: input.name,
      createdBy: input.userId,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(workspaceMemberships).values({
      id: newId(),
      workspaceId,
      userId: input.userId,
      role: 'owner',
      createdAt: now,
    });
  });
  return { workspaceId };
}

export interface WorkspaceMember {
  userId: string;
  email: string;
  displayName: string;
  role: MembershipRole;
  joinedAt: Date;
}

/** Member list; any workspace membership may read it. */
export async function listWorkspaceMembers(
  db: Db,
  workspaceId: string,
): Promise<WorkspaceMember[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      role: workspaceMemberships.role,
      joinedAt: workspaceMemberships.createdAt,
    })
    .from(workspaceMemberships)
    .innerJoin(users, eq(users.id, workspaceMemberships.userId))
    .where(eq(workspaceMemberships.workspaceId, workspaceId))
    .orderBy(
      sql`case ${workspaceMemberships.role} when 'owner' then 0 when 'admin' then 1 else 2 end`,
      asc(workspaceMemberships.createdAt),
    );
  return rows;
}

export async function renameWorkspace(
  db: Db,
  input: { actorRole: MembershipRole; workspaceId: string; name: string; actorUserId: string },
): Promise<{ name: string }> {
  assertCanManage(input.actorRole);
  const updated = await db
    .update(workspaces)
    .set({ name: input.name, updatedAt: new Date() })
    .where(eq(workspaces.id, input.workspaceId))
    .returning({ name: workspaces.name });
  if (!updated[0]) throw new AppError(ErrorCode.NotFound, 'Workspace not found.');
  return { name: updated[0].name };
}

/** Adds a registered, enabled user to a Team Workspace by email. */
export async function addWorkspaceMember(
  db: Db,
  input: {
    actorRole: MembershipRole;
    workspaceKind: WorkspaceKind;
    workspaceId: string;
    email: string;
    role: MembershipRole;
  },
): Promise<WorkspaceMember> {
  assertCanManage(input.actorRole);
  if (input.workspaceKind !== 'team') {
    throw new AppError(ErrorCode.Conflict, 'Members cannot be added to a personal workspace.');
  }
  if (input.role === 'owner') {
    throw new AppError(
      ErrorCode.ValidationError,
      'Ownership is transferred, not granted at member creation.',
    );
  }

  const email = normalizeEmail(input.email);
  const userRows = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName, disabledAt: users.disabledAt })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  const user = userRows[0];
  if (!user) {
    throw new AppError(ErrorCode.NotFound, 'No registered user with that email.');
  }
  if (user.disabledAt) {
    throw new AppError(ErrorCode.Conflict, 'That user account is disabled.');
  }

  const existing = await db
    .select({ id: workspaceMemberships.id })
    .from(workspaceMemberships)
    .where(
      and(eq(workspaceMemberships.workspaceId, input.workspaceId), eq(workspaceMemberships.userId, user.id)),
    )
    .limit(1);
  if (existing[0]) {
    throw new AppError(ErrorCode.Conflict, 'That user is already a member.');
  }

  const now = new Date();
  await db.insert(workspaceMemberships).values({
    id: newId(),
    workspaceId: input.workspaceId,
    userId: user.id,
    role: input.role,
    createdAt: now,
  });
  return { userId: user.id, email: user.email, displayName: user.displayName, role: input.role, joinedAt: now };
}

/**
 * Changes a member's role. `owner` performs an ownership transfer: the current
 * owner steps down to admin in the same transaction (the single-owner partial
 * unique index would otherwise reject the promotion first).
 */
export async function changeWorkspaceMemberRole(
  db: Db,
  input: {
    actorRole: MembershipRole;
    actorUserId: string;
    workspaceId: string;
    targetUserId: string;
    role: MembershipRole;
  },
): Promise<void> {
  if (input.role === 'owner') {
    if (input.actorRole !== 'owner') {
      throw new AppError(ErrorCode.Forbidden, 'Only the owner can transfer ownership.');
    }
    if (input.targetUserId === input.actorUserId) {
      throw new AppError(ErrorCode.Conflict, 'That user already owns the workspace.');
    }
    await db.transaction(async (tx) => {
      const targetRows = await tx
        .select({ id: workspaceMemberships.id })
        .from(workspaceMemberships)
        .where(
          and(
            eq(workspaceMemberships.workspaceId, input.workspaceId),
            eq(workspaceMemberships.userId, input.targetUserId),
          ),
        )
        .limit(1);
      if (!targetRows[0]) throw new AppError(ErrorCode.NotFound, 'That user is not a member.');

      await tx
        .update(workspaceMemberships)
        .set({ role: 'admin' })
        .where(
          and(
            eq(workspaceMemberships.workspaceId, input.workspaceId),
            eq(workspaceMemberships.userId, input.actorUserId),
            eq(workspaceMemberships.role, 'owner'),
          ),
        );
      await tx
        .update(workspaceMemberships)
        .set({ role: 'owner' })
        .where(
          and(
            eq(workspaceMemberships.workspaceId, input.workspaceId),
            eq(workspaceMemberships.userId, input.targetUserId),
          ),
        );
    });
    return;
  }

  assertCanManage(input.actorRole);
  const ownerRows = await db
    .select({ userId: workspaceMemberships.userId })
    .from(workspaceMemberships)
    .where(
      and(eq(workspaceMemberships.workspaceId, input.workspaceId), eq(workspaceMemberships.role, 'owner')),
    )
    .limit(1);
  if (ownerRows[0]?.userId === input.targetUserId) {
    throw new AppError(ErrorCode.Conflict, 'The owner role can only change via ownership transfer.');
  }
  const updated = await db
    .update(workspaceMemberships)
    .set({ role: input.role })
    .where(
      and(
        eq(workspaceMemberships.workspaceId, input.workspaceId),
        eq(workspaceMemberships.userId, input.targetUserId),
        ne(workspaceMemberships.role, 'owner'),
      ),
    )
    .returning({ id: workspaceMemberships.id });
  if (!updated[0]) throw new AppError(ErrorCode.NotFound, 'That user is not a member.');
}

/**
 * Removes a member. Admins/owners may remove anyone except the owner; members
 * may only remove themselves (leaving). An owner must transfer ownership
 * before leaving.
 */
export async function removeWorkspaceMember(
  db: Db,
  input: {
    actorRole: MembershipRole;
    actorUserId: string;
    workspaceId: string;
    targetUserId: string;
  },
): Promise<void> {
  const selfRemoval = input.actorUserId === input.targetUserId;
  if (!selfRemoval) {
    assertCanManage(input.actorRole);
  }
  const targetRows = await db
    .select({ role: workspaceMemberships.role })
    .from(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, input.workspaceId),
        eq(workspaceMemberships.userId, input.targetUserId),
      ),
    )
    .limit(1);
  const target = targetRows[0];
  if (!target) throw new AppError(ErrorCode.NotFound, 'That user is not a member.');
  if (target.role === 'owner') {
    throw new AppError(
      ErrorCode.Conflict,
      selfRemoval
        ? 'Transfer ownership before leaving the workspace.'
        : 'The owner cannot be removed.',
    );
  }
  await db
    .delete(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, input.workspaceId),
        eq(workspaceMemberships.userId, input.targetUserId),
      ),
    );
}

export interface MoveVoiceSessionInput {
  voiceSessionId: string;
  /** The workspace the request is authenticated against (the source). */
  sourceWorkspaceId: string;
  targetWorkspaceId: string;
  actorUserId: string;
}

/**
 * Moves a Voice Session — with its recordings, transcript, note, previews,
 * action items, stages, shares and search projection — into another workspace
 * the actor belongs to. Workspace-scoped tags are re-linked to same-name tags
 * in the target (created there when missing), so tagging survives the move.
 *
 * The source-side authority check (creator or admin/owner may move a session
 * out) runs in the route; this service enforces target membership and does the
 * transactional rewrite.
 */
export async function moveVoiceSessionBetweenWorkspaces(
  db: Db,
  input: MoveVoiceSessionInput,
): Promise<{ sourceWorkspaceId: string; targetWorkspaceId: string }> {
  if (input.sourceWorkspaceId === input.targetWorkspaceId) {
    throw new AppError(ErrorCode.Conflict, 'The session already belongs to that workspace.');
  }

  return db.transaction(async (tx) => {
    const targetRows = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, input.targetWorkspaceId))
      .limit(1);
    if (!targetRows[0]) throw new AppError(ErrorCode.NotFound, 'Target workspace not found.');

    const targetMembership = await tx
      .select({ id: workspaceMemberships.id })
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.workspaceId, input.targetWorkspaceId),
          eq(workspaceMemberships.userId, input.actorUserId),
        ),
      )
      .limit(1);
    if (!targetMembership[0]) {
      throw new AppError(ErrorCode.Forbidden, 'You are not a member of the target workspace.');
    }

    const sessionRows = await tx
      .select({
        id: voiceSessions.id,
        workspaceId: voiceSessions.workspaceId,
        deletedAt: voiceSessions.deletedAt,
      })
      .from(voiceSessions)
      .where(
        and(
          eq(voiceSessions.id, input.voiceSessionId),
          eq(voiceSessions.workspaceId, input.sourceWorkspaceId),
        ),
      )
      .limit(1)
      .for('update');
    const session = sessionRows[0];
    if (!session) throw new AppError(ErrorCode.NotFound, 'Voice session not found.');
    if (session.deletedAt) {
      throw new AppError(ErrorCode.Conflict, 'Recycled sessions cannot be moved.');
    }

    const now = new Date();
    const setWorkspace = { workspaceId: input.targetWorkspaceId };

    await tx
      .update(voiceSessions)
      .set({ ...setWorkspace, updatedAt: now })
      .where(eq(voiceSessions.id, session.id));
    await tx.update(recordings).set(setWorkspace).where(eq(recordings.voiceSessionId, session.id));
    await tx
      .update(processingStages)
      .set(setWorkspace)
      .where(eq(processingStages.voiceSessionId, session.id));
    await tx.update(transcripts).set(setWorkspace).where(eq(transcripts.voiceSessionId, session.id));
    await tx.update(notes).set(setWorkspace).where(eq(notes.voiceSessionId, session.id));
    await tx
      .update(notePreviews)
      .set(setWorkspace)
      .where(eq(notePreviews.voiceSessionId, session.id));
    await tx.update(mindMaps).set(setWorkspace).where(eq(mindMaps.voiceSessionId, session.id));
    await tx
      .update(imageSummaries)
      .set(setWorkspace)
      .where(eq(imageSummaries.voiceSessionId, session.id));
    // Version history is workspace-scoped too: a moved session keeps its past.
    await tx.update(artifactVersions).set(setWorkspace).where(eq(artifactVersions.voiceSessionId, session.id));
    await tx.update(shares).set(setWorkspace).where(eq(shares.voiceSessionId, session.id));
    await tx
      .update(voiceSessionSearch)
      .set(setWorkspace)
      .where(eq(voiceSessionSearch.voiceSessionId, session.id));
    // Ask AI vectors follow the session so the old workspace cannot retrieve
    // the moved content. The table is optional (stock PostgreSQL has no
    // pgvector), so only touch it when it exists.
    const askChunksTable = await tx.execute(
      sql`select to_regclass('public.ask_chunks') as name`,
    );
    if ((askChunksTable[0] as unknown as { name: string | null } | undefined)?.name) {
      await tx.execute(
        sql`update ask_chunks set workspace_id = ${input.targetWorkspaceId} where voice_session_id = ${session.id}`,
      );
    }

    // Re-link tags to same-name tags in the target workspace. The (workspace,
    // name) unique index makes find-or-create deterministic.
    const linkedTags = await tx
      .select({ tagId: tags.id, name: tags.name })
      .from(voiceSessionTags)
      .innerJoin(tags, eq(tags.id, voiceSessionTags.tagId))
      .where(eq(voiceSessionTags.voiceSessionId, session.id));
    if (linkedTags.length > 0) {
      const targetTagIds: string[] = [];
      for (const linked of linkedTags) {
        const existingTarget = await tx
          .select({ id: tags.id })
          .from(tags)
          .where(and(eq(tags.workspaceId, input.targetWorkspaceId), eq(tags.name, linked.name)))
          .limit(1);
        let tagId = existingTarget[0]?.id;
        if (!tagId) {
          tagId = newId();
          await tx.insert(tags).values({ id: tagId, workspaceId: input.targetWorkspaceId, name: linked.name });
        }
        targetTagIds.push(tagId);
      }
      await tx.delete(voiceSessionTags).where(eq(voiceSessionTags.voiceSessionId, session.id));
      for (const tagId of targetTagIds) {
        await tx.insert(voiceSessionTags).values({
          id: newId(),
          voiceSessionId: session.id,
          tagId,
          createdAt: now,
        });
      }
    }

    return { sourceWorkspaceId: input.sourceWorkspaceId, targetWorkspaceId: input.targetWorkspaceId };
  });
}
