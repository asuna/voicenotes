import type { Db } from '@voicenotes/db';
import { workspaces, workspaceMemberships } from '@voicenotes/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '@voicenotes/domain';

export interface UserWorkspaceContext extends WorkspaceContext {
  workspaceName: string;
}

/**
 * Loads the caller's workspace context.
 *
 * A user may hold memberships in several workspaces (their Personal Workspace
 * plus any Team Workspaces). `requestedWorkspaceId` — normally forwarded from
 * the `x-workspace-id` request header — selects among them and must match an
 * existing membership. Without it the Personal Workspace wins, falling back to
 * the oldest membership for resilience.
 */
export async function getUserWorkspaceContext(
  db: Db,
  userId: string,
  requestedWorkspaceId?: string | null,
): Promise<UserWorkspaceContext | null> {
  const selection = {
    workspaceId: workspaces.id,
    workspaceKind: workspaces.kind,
    workspaceName: workspaces.name,
    role: workspaceMemberships.role,
  };

  if (requestedWorkspaceId) {
    const rows = await db
      .select(selection)
      .from(workspaceMemberships)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMemberships.workspaceId))
      .where(
        and(
          eq(workspaceMemberships.userId, userId),
          eq(workspaces.id, requestedWorkspaceId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return row;
  }

  const rows = await db
    .select(selection)
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMemberships.workspaceId))
    .where(eq(workspaceMemberships.userId, userId))
    .orderBy(
      // Personal workspace first, then oldest membership.
      sql`case when ${workspaces.kind} = 'personal' then 0 else 1 end`,
      asc(workspaces.createdAt),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return row;
}
