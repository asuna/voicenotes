import type { Db } from '@voicenotes/db';
import { workspaces, workspaceMemberships } from '@voicenotes/db';
import { eq } from 'drizzle-orm';
import type { WorkspaceContext } from '@voicenotes/domain';

/** Loads the caller's workspace context. The MVP has exactly one membership. */
export async function getUserWorkspaceContext(
  db: Db,
  userId: string,
): Promise<WorkspaceContext & { workspaceName: string } | null> {
  const rows = await db
    .select({
      workspaceId: workspaces.id,
      workspaceKind: workspaces.kind,
      workspaceName: workspaces.name,
      role: workspaceMemberships.role,
    })
    .from(workspaceMemberships)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMemberships.workspaceId))
    .where(eq(workspaceMemberships.userId, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    workspaceId: row.workspaceId,
    workspaceKind: row.workspaceKind,
    workspaceName: row.workspaceName,
    role: row.role,
  };
}
