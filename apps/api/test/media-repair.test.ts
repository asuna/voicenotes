import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  relinkMisplaced,
  scanRecordings,
  shardedPath,
  summarize,
} from '../src/lib/media-repair.js';

/**
 * A release that moves the media volume leaves the database intact while every
 * recording 404s. The repair core has to find the objects under the old root
 * (sharded or flat), report what is gone, and move what it found into place.
 */
describe('media repair', () => {
  let primary: string;
  let legacy: string;

  beforeEach(async () => {
    primary = await mkdtemp(join(tmpdir(), 'vn-repair-new-'));
    legacy = await mkdtemp(join(tmpdir(), 'vn-repair-old-'));
  });

  afterEach(async () => {
    await rm(primary, { recursive: true, force: true });
    await rm(legacy, { recursive: true, force: true });
  });

  const present = { key: 'PpRrEeSs112233_-present', sizeBytes: 5 };
  const moved = { key: 'MmOoVvEe445566_-moved', sizeBytes: 5 };
  const flat = { key: 'FfLlAaTt778899_-flat', sizeBytes: 5 };
  const gone = { key: 'GgOoNnEe001122_-gone', sizeBytes: 5 };

  async function seed(): Promise<void> {
    const presentPath = shardedPath(primary, present.key);
    await mkdir(join(presentPath, '..'), { recursive: true });
    await writeFile(presentPath, 'alive');

    const movedPath = shardedPath(legacy, moved.key);
    await mkdir(join(movedPath, '..'), { recursive: true });
    await writeFile(movedPath, 'moved');
    await writeFile(join(legacy, flat.key), 'flat!');
  }

  it('classifies present, misplaced and missing objects', async () => {
    await seed();
    const entries = await scanRecordings(primary, [legacy], [present, moved, flat, gone]);
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));

    expect(byKey.get(present.key)!.foundAt).toBe(shardedPath(primary, present.key));
    expect(byKey.get(moved.key)!.foundAt).toBe(shardedPath(legacy, moved.key));
    expect(byKey.get(flat.key)!.foundAt).toBe(join(legacy, flat.key));
    expect(byKey.get(gone.key)!.foundAt).toBeNull();

    expect(summarize(entries)).toMatchObject({ total: 4, ok: 1, misplaced: 2, missing: 1 });
  });

  it('flags a size mismatch instead of silently accepting the file', async () => {
    await seed();
    const entries = await scanRecordings(primary, [legacy], [{ ...moved, sizeBytes: 99 }, gone]);
    const summary = summarize(entries);
    expect(summary.misplaced).toBe(1);
    expect(summary.sizeMismatch).toBe(1);
  });

  it('moves misplaced objects into the canonical layout', async () => {
    await seed();
    const entries = await scanRecordings(primary, [legacy], [present, moved, flat, gone]);
    const relocated = await relinkMisplaced(entries);
    expect(relocated).toHaveLength(2);

    expect(existsSync(shardedPath(primary, moved.key))).toBe(true);
    expect(existsSync(shardedPath(primary, flat.key))).toBe(true);
    expect(existsSync(shardedPath(legacy, moved.key))).toBe(false);
    expect(await readFile(shardedPath(primary, moved.key), 'utf8')).toBe('moved');

    // A second scan is clean apart from the genuinely missing object.
    const after = await scanRecordings(primary, [legacy], [present, moved, flat, gone]);
    expect(summarize(after)).toMatchObject({ ok: 3, misplaced: 0, missing: 1 });
  });
});
