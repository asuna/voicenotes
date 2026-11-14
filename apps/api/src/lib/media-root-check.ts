import { stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Boot-time sanity check for the media root.
 *
 * Recordings are addressed by an opaque storage key, so the database alone is
 * useless without the volume that holds the shards. When a release changes
 * where media is mounted (a new volume because the compose project name moved,
 * a changed MEDIA_ROOT, a `down -v`) the app keeps starting happily and every
 * playback 404s. Sampling a few keys at boot turns that silent failure into one
 * actionable log line.
 */
export interface MediaRootSample {
  key: string;
}

const SAMPLE_SIZE = 5;

async function shardedExists(root: string, key: string): Promise<boolean> {
  const info = await stat(join(root, key.slice(0, 1), key.slice(1, 2), key), { throwIfNoEntry: false });
  return Boolean(info);
}

/** Returns a warning message when no sampled recording can be found, else null. */
export async function mediaRootWarning(
  root: string,
  legacyRoots: string[],
  sample: MediaRootSample[],
): Promise<string | null> {
  const keys = sample.slice(0, SAMPLE_SIZE).map((row) => row.key);
  if (keys.length === 0) return null;

  for (const key of keys) {
    for (const candidate of [root, ...legacyRoots]) {
      if (await shardedExists(candidate, key)) return null;
    }
  }

  return [
    `none of the ${keys.length} sampled recordings exist under MEDIA_ROOT=${root}`,
    legacyRoots.length > 0 ? `or the legacy roots (${legacyRoots.join(', ')})` : '(no legacy roots configured)',
    '— existing sessions will answer 404 for their audio.',
    'If the media volume moved, set VN_MEDIA_LEGACY_ROOTS to the old path and/or run',
    '`pnpm --filter @voicenotes/api media:repair --search /old/path --fix`.',
  ].join(' ');
}
