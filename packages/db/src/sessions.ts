import { lt } from 'drizzle-orm';
import { authSessions } from './schema.js';
import type { Db } from './index.js';

/** Housekeeping: delete sessions past their absolute expiry. */
export async function pruneExpiredSessions(db: Db, now: Date = new Date()): Promise<void> {
  await db.delete(authSessions).where(lt(authSessions.absoluteExpiresAt, now));
}
