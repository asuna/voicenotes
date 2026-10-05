import type { Readable } from 'node:stream';

/**
 * Storage keys are opaque server-generated tokens. Client-controlled strings
 * never become key fragments; the local adapter must refuse any key that could
 * traverse paths.
 */
export function isValidMediaKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(key) && !key.includes('/') && !key.includes('..');
}

export function newMediaKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

export interface MediaStat {
  key: string;
  size: number;
}

/**
 * Byte storage behind opaque keys. The MVP adapter is local-disk; a future S3
 * adapter implements the same contract without changing callers.
 */
export interface MediaStore {
  /**
   * Appends bytes at an exact offset. Re-delivery of an identical part is a
   * no-op reported as 'duplicate'; conflicting bytes are rejected.
   */
  appendPart(key: string, data: Buffer, expectedOffset: number): Promise<'appended' | 'duplicate'>;
  /** Completion is atomic: from here on the object is addressable as a whole. */
  finalize(key: string, expectedSize?: number): Promise<MediaStat>;
  stat(key: string): Promise<MediaStat | null>;
  read(key: string): Promise<Readable>;
  readRange(key: string, start: number, endInclusive: number): Promise<Readable>;
  /** Idempotent: deleting a missing object resolves successfully. */
  delete(key: string): Promise<void>;
  /** Local-disk-only escape hatch for local tools (ffprobe). */
  localPath(key: string): string;
}
