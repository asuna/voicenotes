import { lt } from 'drizzle-orm';
import { requestLogs, type Db } from '@voicenotes/db';
import { newId } from '@voicenotes/domain';

export interface RequestLogEntry {
  level: 'info' | 'warn' | 'error';
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  requestId: string;
  actorUserId: string | null;
  actorEmail: string | null;
  workspaceId: string | null;
  errorCode: string | null;
  message: string | null;
}

/** Paths whose own traffic would flood the log it serves. */
const IGNORED_PREFIXES = ['/api/ops/logs', '/health/', '/_next/', '/favicon'];

export function isLoggedRequest(path: string): boolean {
  return !IGNORED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Status → level: 5xx is an error, 4xx a warning, everything else info. */
export function logLevelForStatus(statusCode: number): RequestLogEntry['level'] {
  if (statusCode >= 500) return 'error';
  if (statusCode >= 400) return 'warn';
  return 'info';
}

/**
 * Writes one row per finished request. Best-effort by design: a failed insert
 * (database busy, shutting down) must never affect the response, so the write
 * is fire-and-forget and the error is swallowed.
 */
export function recordRequestLog(db: Db, entry: RequestLogEntry): void {
  void db
    .insert(requestLogs)
    .values({ id: newId(), ...entry })
    .catch(() => undefined);
}

/**
 * Retention sweep: request rows older than the window are deleted. Runs from
 * the worker's housekeeping loop, so a restarted deployment cleans up after
 * itself without an extra scheduler.
 */
export async function pruneRequestLogs(
  db: Db,
  retentionDays: number,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const deleted = await db
    .delete(requestLogs)
    .where(lt(requestLogs.createdAt, cutoff))
    .returning({ id: requestLogs.id });
  return deleted.length;
}
