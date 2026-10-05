import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalMediaStore } from '../src/lib/media/local-media-store.js';

describe('LocalMediaStore contract', () => {
  let store: LocalMediaStore;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vn-media-store-'));
    store = new LocalMediaStore(root);
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const KEY = 'AbCdEf123456_-xyz789';
  const OTHER_KEY = 'ZzYyXw987654_-abc321';

  it('appends parts at exact offsets and finalizes', async () => {
    const part1 = Buffer.from('hello ');
    const part2 = Buffer.from('world');
    await store.appendPart(KEY, part1, 0);
    await store.appendPart(KEY, part2, part1.length);
    const finalized = await store.finalize(KEY);
    expect(finalized.size).toBe(part1.length + part2.length);

    const stream = await store.read(KEY);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('hello world');
  });

  it('treats re-delivery of identical parts as idempotent', async () => {
    const part = Buffer.from('world');
    await store.appendPart(KEY, part, 6); // already stored, same content
    const after = await store.stat(KEY);
    expect(after?.size).toBe(11);
  });

  it('rejects conflicting duplicate parts and gaps', async () => {
    await expect(store.appendPart(KEY, Buffer.from('XXXXX'), 6)).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(store.appendPart(OTHER_KEY, Buffer.from('x'), 5)).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('reads ranges without re-downloading everything', async () => {
    const range = await store.readRange(KEY, 6, 10);
    const chunks: Buffer[] = [];
    for await (const chunk of range) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('world');
  });

  it('stat returns null for missing objects and delete is idempotent', async () => {
    expect(await store.stat(OTHER_KEY)).toBeNull();
    await store.delete(OTHER_KEY);
    await store.delete(OTHER_KEY); // still resolved
    expect(await store.stat(OTHER_KEY)).toBeNull();
  });

  it('refuses user-controlled path fragments in keys', async () => {
    for (const bad of ['../etc/passwd', 'a/b', '', 'short', 'dots..']) {
      await expect(store.appendPart(bad, Buffer.from('x'), 0)).rejects.toSatisfy(
        (error: unknown) => (error as { code?: string }).code === 'validation_error',
      );
      await expect(store.readRange(bad, 0, 1)).rejects.toSatisfy(
        (error: unknown) => (error as { code?: string }).code === 'validation_error',
      );
    }
  });

  it('rejects finalizing or reading objects that were never stored', async () => {
    await expect(store.finalize(OTHER_KEY)).rejects.toMatchObject({ code: 'not_found' });
    await expect(store.read(OTHER_KEY)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('stores objects under nested opaque paths inside the root', async () => {
    const path = store.localPath(KEY);
    expect(path.startsWith(root)).toBe(true);
    expect(path).not.toContain('..');
    const info = await stat(path);
    expect(info.isFile()).toBe(true);
  });
});
