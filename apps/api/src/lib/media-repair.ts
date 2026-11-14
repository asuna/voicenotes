import { copyFile, mkdir, rename, stat, unlink } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Media repair core (see `src/media-repair.ts` for the CLI). Recordings are
 * addressed as `<MEDIA_ROOT>/<k0>/<k1>/<key>`; when a release moved the media
 * volume, the rows survive but every read 404s. This scans the database view of
 * the world against the disk and can re-link the misplaced objects.
 */
export interface MediaRepairRow {
  key: string;
  sizeBytes: number;
}

export interface MediaRepairEntry {
  key: string;
  sizeBytes: number;
  /** Where this release expects the object. */
  canonical: string;
  /** Where it actually is (canonical when nothing is wrong), or null if gone. */
  foundAt: string | null;
  sizeMatches: boolean;
}

export function shardedPath(root: string, key: string): string {
  return join(root, key.slice(0, 1), key.slice(1, 2), key);
}

/** Depth-first search for a file named exactly `key`, skipping node_modules. */
function findFile(root: string, key: string, maxDepth = 6): string | null {
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.name === key) {
        return full;
      }
    }
  }
  return null;
}

/** Locates a key under the given roots: sharded layout, flat layout, then search. */
export function findInRoots(roots: string[], key: string): string | null {
  for (const root of roots) {
    const sharded = shardedPath(root, key);
    if (existsSync(sharded)) return sharded;
    const flat = join(root, key);
    if (existsSync(flat)) return flat;
    const found = findFile(root, key);
    if (found) return found;
  }
  return null;
}

export async function scanRecordings(
  primary: string,
  fallbackRoots: string[],
  rows: MediaRepairRow[],
): Promise<MediaRepairEntry[]> {
  const entries: MediaRepairEntry[] = [];
  for (const row of rows) {
    const canonical = shardedPath(primary, row.key);
    const info = await stat(canonical, { throwIfNoEntry: false });
    if (info) {
      entries.push({
        key: row.key,
        sizeBytes: row.sizeBytes,
        canonical,
        foundAt: canonical,
        sizeMatches: info.size === row.sizeBytes,
      });
      continue;
    }
    const foundAt = findInRoots(fallbackRoots, row.key);
    const foundInfo = foundAt ? await stat(foundAt, { throwIfNoEntry: false }) : null;
    entries.push({
      key: row.key,
      sizeBytes: row.sizeBytes,
      canonical,
      foundAt,
      sizeMatches: foundInfo ? foundInfo.size === row.sizeBytes : false,
    });
  }
  return entries;
}

export function isMisplaced(entry: MediaRepairEntry): boolean {
  return entry.foundAt !== null && entry.foundAt !== entry.canonical;
}

/**
 * Moves misplaced objects into the canonical location. Cross-device moves fall
 * back to copy + unlink, which is what happens when the old volume is a
 * different mount.
 */
export async function relinkMisplaced(
  entries: MediaRepairEntry[],
): Promise<Array<{ key: string; from: string; to: string }>> {
  const moved: Array<{ key: string; from: string; to: string }> = [];
  for (const entry of entries.filter(isMisplaced)) {
    const from = entry.foundAt!;
    const to = entry.canonical;
    await mkdir(dirname(to), { recursive: true });
    try {
      await rename(from, to);
    } catch {
      await copyFile(from, to);
      await unlink(from);
    }
    moved.push({ key: entry.key, from, to });
  }
  return moved;
}

export function summarize(entries: MediaRepairEntry[]) {
  return {
    total: entries.length,
    ok: entries.filter((entry) => entry.foundAt === entry.canonical && entry.sizeMatches).length,
    misplaced: entries.filter(isMisplaced).length,
    missing: entries.filter((entry) => entry.foundAt === null).length,
    sizeMismatch: entries.filter((entry) => entry.foundAt !== null && !entry.sizeMatches).length,
  };
}
