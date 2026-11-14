import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mediaRootWarning } from '../src/lib/media-root-check.js';

/**
 * The boot check exists because a moved media volume keeps the app healthy while
 * every recording 404s; it must stay quiet when files resolve and shout when the
 * sample cannot be found anywhere.
 */
describe('media root boot check', () => {
  let primary: string;
  let legacy: string;

  beforeEach(async () => {
    primary = await mkdtemp(join(tmpdir(), 'vn-root-check-new-'));
    legacy = await mkdtemp(join(tmpdir(), 'vn-root-check-old-'));
  });

  afterEach(async () => {
    await rm(primary, { recursive: true, force: true });
    await rm(legacy, { recursive: true, force: true });
  });

  const sample = [{ key: 'AaBbCc112233_-one' }, { key: 'DdEeFf445566_-two' }];

  async function store(root: string, key: string): Promise<void> {
    const path = join(root, key.slice(0, 1), key.slice(1, 2), key);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'bytes');
  }

  it('stays quiet when the sample resolves in the primary root', async () => {
    await store(primary, sample[0]!.key);
    expect(await mediaRootWarning(primary, [], sample)).toBeNull();
  });

  it('stays quiet when only a legacy root has the files', async () => {
    await store(legacy, sample[1]!.key);
    expect(await mediaRootWarning(primary, [legacy], sample)).toBeNull();
  });

  it('warns with the repair hint when nothing resolves', async () => {
    const warning = await mediaRootWarning(primary, [legacy], sample);
    expect(warning).toContain(primary);
    expect(warning).toContain('media:repair');
    expect(warning).toContain('404');
  });

  it('say nothing when there are no recordings yet', async () => {
    expect(await mediaRootWarning(primary, [], [])).toBeNull();
  });
});
