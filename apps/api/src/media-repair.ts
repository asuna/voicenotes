import { resolve } from 'node:path';
import { createDb, recordings } from '@voicenotes/db';
import { legacyMediaRoots, mediaToolEnvSchema } from './env.js';
import { relinkMisplaced, scanRecordings, summarize } from './lib/media-repair.js';

/**
 * Media doctor / repair for deployments whose media volume moved between
 * releases. Recordings are addressed as `<MEDIA_ROOT>/<k0>/<k1>/<key>`; when a
 * release changed the mount path (or a volume was re-attached elsewhere), every
 * file is still on disk but the API answers 404 for each recording.
 *
 * The command walks the database, looks for each missing object under the
 * configured legacy roots (and any `--search` directory), and — with `--fix` —
 * moves it back into the canonical location. Scanning is read-only by default.
 *
 * Usage:
 *   pnpm --filter @voicenotes/api media:repair
 *   pnpm --filter @voicenotes/api media:repair --search /old/media --fix
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const fix = argv.includes('--fix');
  const searchIndex = argv.indexOf('--search');
  const searchRoots =
    searchIndex >= 0 ? (argv[searchIndex + 1]?.split(',').map((root) => root.trim()) ?? []) : [];

  const env = mediaToolEnvSchema.parse(process.env);
  const primary = resolve(env.MEDIA_ROOT);
  const legacy = legacyMediaRoots(env.VN_MEDIA_LEGACY_ROOTS).map((root) => resolve(root));
  const extra = searchRoots.map((root) => resolve(root)).filter((root) => root !== primary);

  console.log(`MEDIA_ROOT       ${primary}`);
  console.log(`legacy roots     ${legacy.length > 0 ? legacy.join(', ') : '(none)'}`);
  console.log(`search roots     ${extra.length > 0 ? extra.join(', ') : '(none)'}`);
  console.log(`mode             ${fix ? 'fix (moves files into place)' : 'report only'}\n`);

  const db = createDb(env.DATABASE_URL);
  const rows = await db
    .select({ key: recordings.storageKey, sizeBytes: recordings.sizeBytes })
    .from(recordings);

  const entries = await scanRecordings(primary, [...legacy, ...extra], rows);
  for (const entry of entries) {
    const status =
      entry.foundAt === null ? 'MISSING' : entry.foundAt === entry.canonical ? 'ok' : `found ${entry.foundAt}`;
    const sizeNote = entry.sizeMatches ? '' : ` (size mismatch: expected ${entry.sizeBytes})`;
    console.log(`${status.padEnd(48)} ${entry.key}${sizeNote}`);
  }

  if (fix) {
    for (const moved of await relinkMisplaced(entries)) {
      console.log(`relinked ${moved.key} -> ${moved.to}`);
    }
  }

  const summary = summarize(entries);
  console.log(
    `\n${summary.total} recordings: ${summary.ok} ok, ${summary.misplaced} misplaced, ${summary.missing} missing, ${summary.sizeMismatch} with a size mismatch`,
  );
  if (summary.misplaced > 0 && !fix) {
    console.log('Re-run with --fix to move the misplaced files into MEDIA_ROOT.');
  }
  if (summary.missing > 0) {
    console.log(
      'Missing objects cannot be rebuilt from the database: restore them from a backup of the media volume, or point VN_MEDIA_LEGACY_ROOTS at the old volume and re-run.',
    );
  }
  await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  process.exitCode = summary.missing + summary.sizeMismatch > 0 ? 1 : 0;
}

await main();
