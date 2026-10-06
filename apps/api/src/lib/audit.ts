import { auditEvents, type Db } from '@voicenotes/db';

export interface AuditInput {
  workspaceId: string | null;
  actorUserId: string | null;
  action: string;
  resourceKind: string;
  resourceId: string;
  summary?: string;
}

/** Sensitive-change audit trail: IDs + safe summary only. */
export async function recordAudit(db: Db, input: AuditInput): Promise<void> {
  const { auditEvents } = await import('@voicenotes/db');
  await db.insert(auditEvents).values({
    id: crypto.randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: input.action,
    resourceKind: input.resourceKind,
    resourceId: input.resourceId,
    summary: input.summary ?? '',
  });
}
