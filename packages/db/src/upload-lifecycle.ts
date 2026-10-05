import { and, eq, lt } from 'drizzle-orm';
import type { MediaStore } from '@voicenotes/domain';
import { uploadSessions } from './schema.js';
import type { Db } from './index.js';

/** Worker sweep: expire stale open upload sessions and delete their bytes. */
export async function pruneExpiredUploadSessions(
  db: Db,
  store: MediaStore,
  now: Date = new Date(),
): Promise<number> {
  const expired = await db
    .select({ id: uploadSessions.id, storageKey: uploadSessions.storageKey })
    .from(uploadSessions)
    .where(and(eq(uploadSessions.status, 'open'), lt(uploadSessions.expiresAt, now)))
    .limit(200);
  for (const row of expired) {
    await store.delete(row.storageKey);
  }
  if (expired.length > 0) {
    await db
      .update(uploadSessions)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(uploadSessions.status, 'open'), lt(uploadSessions.expiresAt, now)));
  }
  return expired.length;
}
