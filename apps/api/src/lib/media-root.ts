import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/** Readiness probe for the local media volume: the root must exist and be writable. */
export async function checkMediaRootWritable(mediaRoot: string): Promise<boolean> {
  try {
    await mkdir(mediaRoot, { recursive: true });
    const probe = join(mediaRoot, `.probe-${randomBytes(6).toString('hex')}`);
    await writeFile(probe, 'ok');
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}
