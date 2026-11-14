// Voice Notes integrity check: run after a restore (or periodically).
// Usage: DATABASE_URL=... MEDIA_ROOT=... pnpm --filter @voicenotes/db exec tsx ../../scripts/integrity-check.mts
import { createDb, runMigrations, LocalMediaStore } from "@voicenotes/db";

const db = createDb(process.env.DATABASE_URL ?? "postgres://localhost/voicenotes");
const legacyRoots = (process.env.VN_MEDIA_LEGACY_ROOTS ?? "")
  .split(",")
  .map((root) => root.trim())
  .filter(Boolean);
// Same lookup rules as the API: canonical root first, then legacy roots.
const store = new LocalMediaStore(process.env.MEDIA_ROOT ?? "/var/lib/voicenotes/media", legacyRoots);

// 1. Migrations at head?
await runMigrations(db);
console.log("migrations at head");

// 2. Every recording has media.
const recordings = (await db.execute(
  "select voice_session_id, storage_key from recordings",
)) as unknown as Array<{ voice_session_id: string; storage_key: string }>;
let missing = 0;
for (const row of recordings) {
  if (!(await store.stat(row.storage_key))) {
    console.error(`missing media for recording ${row.voice_session_id} (${row.storage_key})`);
    missing += 1;
  }
}
if (missing > 0) {
  console.error(`${missing} recordings missing media`);
  console.error(
    "If the media volume moved, set VN_MEDIA_LEGACY_ROOTS to the old path, or re-link the files with " +
      "`pnpm --filter @voicenotes/api media:repair --search /old/path --fix`.",
  );
  process.exit(1);
}
console.log(`all ${recordings.length} recordings have media`);

// 3. No orphan sessions (workspace ownership intact).
const orphanSessions = (await db.execute(
  "select count(*)::int as count from voice_sessions vs left join workspaces w on w.id = vs.workspace_id where w.id is null",
)) as unknown as Array<{ count: number }>;
if ((orphanSessions[0]?.count ?? 0) > 0) {
  console.error(`${orphanSessions[0].count} orphan sessions`);
  process.exit(1);
}
console.log("no orphan sessions");

// 4. Stalled attempts (worker recovery will requeue, but report).
const stuck = (await db.execute(
  "select count(*)::int as count from processing_attempts where status = 'running' and lease_expires_at < now()",
)) as unknown as Array<{ count: number }>;
if ((stuck[0]?.count ?? 0) > 0) {
  console.warn(`${stuck[0].count} attempts with expired leases (worker will recover)`);
} else {
  console.log("no stalled attempts");
}
