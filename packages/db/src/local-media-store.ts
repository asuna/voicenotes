import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rm, stat, truncate } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError, ErrorCode, isValidMediaKey, type MediaStore, type MediaStat } from '@voicenotes/domain';

/**
 * Local filesystem adapter. Objects live under
 * `<root>/<key[0]>/<key[1]>/<key>`; keys are validated opaque tokens so
 * user-controlled strings can never form path fragments.
 *
 * Writes always land in `root`. Reads additionally look in `legacyRoots`, for
 * deployments whose media volume moved between releases (e.g. `/data/media` →
 * `/repo/data/media`): the old objects stay readable in place instead of
 * returning 404 until an operator re-links them with `media:repair`.
 */
export class LocalMediaStore implements MediaStore {
  constructor(
    private readonly root: string,
    /** Extra roots searched (canonical layout first, then flat `<root>/<key>`). */
    private readonly legacyRoots: string[] = [],
  ) {
    if (!resolve(root)) throw new Error('media root required');
  }

  private pathOf(key: string): string {
    if (!isValidMediaKey(key)) {
      throw new AppError(ErrorCode.ValidationError, 'Invalid storage key.');
    }
    return join(this.root, key.slice(0, 1), key.slice(1, 2), key);
  }

  /** Every place a stored object may live: canonical first, then legacy roots. */
  private candidatePaths(key: string): string[] {
    const canonical = this.pathOf(key);
    const candidates = [canonical];
    const shard = join(key.slice(0, 1), key.slice(1, 2), key);
    for (const legacy of this.legacyRoots) {
      candidates.push(join(legacy, shard), join(legacy, key));
    }
    return candidates;
  }

  /**
   * First existing copy of `key`. Returns the canonical path when it wins, so
   * callers that only need the path keep behaving as before.
   */
  async locate(key: string): Promise<string | null> {
    for (const candidate of this.candidatePaths(key)) {
      const info = await stat(candidate, { throwIfNoEntry: false });
      if (info) return candidate;
    }
    return null;
  }

  /**
   * Sync disk path for local tools (ffprobe). Prefers an existing copy so a
   * recording that still lives in a legacy root stays transcribable; otherwise
   * the canonical path (where new writes go).
   */
  localPath(key: string): string {
    const candidates = this.candidatePaths(key);
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return candidates[0]!;
  }

  async appendPart(key: string, data: Buffer, expectedOffset: number): Promise<'appended' | 'duplicate'> {
    const path = this.pathOf(key);
    const current = await stat(path, { throwIfNoEntry: false });
    const currentSize = current?.size ?? 0;
    if (expectedOffset > currentSize) {
      throw new AppError(ErrorCode.Conflict, 'Gap in upload: offset beyond current size.');
    }
    if (expectedOffset < currentSize) {
      // Duplicate delivery: verify the already-stored bytes are identical.
      const existing = createReadStream(path, { start: expectedOffset, end: expectedOffset + data.length - 1 });
      const chunks: Buffer[] = [];
      for await (const chunk of existing) chunks.push(chunk as Buffer);
      const stored = Buffer.concat(chunks);
      if (stored.length === data.length && stored.equals(data)) return 'duplicate';
      throw new AppError(ErrorCode.Conflict, 'Conflicting upload part content.');
    }
    await mkdir(dirname(path), { recursive: true });
    await pipeline(Readable.from([data]), createWriteStream(path, { flags: current ? 'r+' : 'w', start: expectedOffset }));
    return 'appended';
  }

  async finalize(key: string, expectedSize?: number): Promise<MediaStat> {
    const path = await this.locate(key);
    if (!path) throw new AppError(ErrorCode.NotFound, 'Stored media is missing.');
    const info = await stat(path, { throwIfNoEntry: false });
    if (!info) throw new AppError(ErrorCode.NotFound, 'Stored media is missing.');
    if (expectedSize !== undefined && info.size !== expectedSize) {
      throw new AppError(ErrorCode.Conflict, 'Stored media size mismatch.');
    }
    return { key, size: info.size };
  }

  async stat(key: string): Promise<MediaStat | null> {
    const located = await this.locate(key);
    if (!located) return null;
    const info = await stat(located, { throwIfNoEntry: false });
    return info ? { key, size: info.size } : null;
  }

  async read(key: string): Promise<Readable> {
    const located = await this.locate(key); // also validates the key
    if (!located) throw new AppError(ErrorCode.NotFound, 'Stored media is missing.');
    return createReadStream(located);
  }

  async readRange(key: string, start: number, endInclusive: number): Promise<Readable> {
    if (start < 0 || endInclusive < start) {
      throw new AppError(ErrorCode.ValidationError, 'Invalid range.');
    }
    const path = await this.locate(key);
    if (!path) throw new AppError(ErrorCode.NotFound, 'Stored media is missing.');
    const info = await stat(path, { throwIfNoEntry: false });
    if (!info) throw new AppError(ErrorCode.NotFound, 'Stored media is missing.');
    const end = Math.min(endInclusive, info.size - 1);
    if (start >= info.size) {
      // Empty stream for a saturated range.
      const empty = new PassThrough();
      empty.end();
      return empty;
    }
    return createReadStream(path, { start, end });
  }

  async delete(key: string): Promise<void> {
    // Idempotent: missing objects are already in the desired state.
    await rm(this.pathOf(key), { force: true });
  }

  async truncateTo(key: string, size: number): Promise<void> {
    await truncate(this.pathOf(key), size);
  }
}
