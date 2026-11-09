'use client';

import { apiFetch } from '@/lib/api-client';

/**
 * Ordered live uploader for loopback recordings.
 *
 * MediaRecorder hands us Blob chunks on a timer; they must reach the storage
 * key strictly in production order, so every chunk is appended to a promise
 * chain and sent as one `PUT …/parts?offset=<confirmedBytes>` part. A chunk is
 * released for GC as soon as the server confirms it, keeping memory flat for
 * hour-long recordings. Resending an already-stored offset is safe: the server
 * answers `duplicate: true` and advances past it, which also covers the
 * "network died after the bytes landed" case.
 */

export interface LoopbackUploadTarget {
  sessionId: string;
  chunkSize: number;
}

export interface LoopbackCompleteResult {
  voiceSessionId: string;
}

const PART_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 500;

export class LoopbackUploadClosedError extends Error {
  constructor() {
    super('upload session is no longer open');
    this.name = 'LoopbackUploadClosedError';
  }
}

export class LoopbackUploader {
  private sessionId: string | null = null;
  private offset = 0;
  private tail: Promise<void> = Promise.resolve();
  private failed = false;

  get uploadedBytes(): number {
    return this.offset;
  }

  get id(): string | null {
    return this.sessionId;
  }

  /** Creates the server-side upload session; `sizeBytes` stays unknown. */
  async open(filename: string, options: Record<string, unknown>): Promise<LoopbackUploadTarget> {
    const response = await apiFetch('/api/uploads/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename, options }),
    });
    if (!response.ok) {
      throw new Error(await errorCodeOf(response, 'session_failed'));
    }
    const body = (await response.json()) as { id: string; chunkSize: number };
    this.sessionId = body.id;
    this.offset = 0;
    return { sessionId: body.id, chunkSize: body.chunkSize };
  }

  /**
   * Queues one chunk for ordered upload. Resolves when the server confirmed
   * the bytes; rejects (and fails the queue) after the retry budget is spent.
   */
  push(chunk: Blob): Promise<void> {
    const run = this.tail.then(() => this.sendPart(chunk));
    // Never let one failure poison later cancel()/complete() chain calls.
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async sendPart(chunk: Blob): Promise<void> {
    if (this.failed) throw new Error('uploader already failed');
    let lastError: unknown = null;
    for (let attempt = 0; attempt < PART_ATTEMPTS; attempt++) {
      try {
        const response = await apiFetch(
          `/api/uploads/sessions/${this.sessionId}/parts?offset=${this.offset}`,
          { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: chunk },
        );
        if (response.ok) {
          const body = (await response.json()) as { storedBytes: number; duplicate: boolean };
          // storedBytes is authoritative; duplicate responses (retry after a
          // lost ACK) still advance the offset past this chunk.
          this.offset = body.duplicate ? this.offset + chunk.size : body.storedBytes;
          return;
        }
        if (response.status === 409 || response.status === 410) {
          if (await this.sessionIsClosed()) throw new LoopbackUploadClosedError();
          // Session still open: keep retrying at the confirmed offset.
          lastError = new Error(`part conflict: ${response.status}`);
        } else {
          lastError = new Error(`part failed: ${response.status}`);
        }
      } catch (error) {
        if (error instanceof LoopbackUploadClosedError) {
          this.failed = true;
          throw error;
        }
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * (attempt + 1)));
    }
    this.failed = true;
    throw lastError instanceof Error ? lastError : new Error('part failed');
  }

  private async sessionIsClosed(): Promise<boolean> {
    try {
      const response = await apiFetch(`/api/uploads/sessions/${this.sessionId}`);
      if (!response.ok) return true;
      const body = (await response.json()) as { status: string; receivedBytes: number | null };
      if (body.status !== 'open') return true;
      // If the server holds different bytes than we confirmed, the stream
      // cannot be healed from memory (earlier chunks are already released).
      return body.receivedBytes !== null && body.receivedBytes !== this.offset;
    } catch {
      return true;
    }
  }

  /** Completes the session and returns the created voice session id. */
  async complete(): Promise<LoopbackCompleteResult> {
    const response = await apiFetch(`/api/uploads/sessions/${this.sessionId}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!response.ok) {
      throw new Error(await errorCodeOf(response, 'complete_failed'));
    }
    return (await response.json()) as LoopbackCompleteResult;
  }

  /** Best-effort discard of the session and its stored bytes. */
  async cancel(): Promise<void> {
    const sessionId = this.sessionId;
    this.sessionId = null;
    if (!sessionId) return;
    try {
      await apiFetch(`/api/uploads/sessions/${sessionId}/cancel`, { method: 'POST' });
    } catch {
      // Cancellation is advisory; TTL cleanup catches stragglers.
    }
  }
}

async function errorCodeOf(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  return payload?.error?.code ?? fallback;
}
