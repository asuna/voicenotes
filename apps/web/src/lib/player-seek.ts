/**
 * One-shot seek requests between mind-map nodes and the recording player.
 * The player lives in the transcript tab while the mind map lives in its own
 * tab; a jump switches tabs (RSC navigation remounts the player), so the
 * request is stored module-side and consumed once on player mount.
 */
export interface PendingSeek {
  ms: number;
  /** Monotonic token so stale clicks never replay after consumption. */
  nonce: number;
}

let pending: (PendingSeek & { sessionId: string }) | null = null;
let nonce = 0;

export function requestSeek(sessionId: string, ms: number): void {
  nonce += 1;
  pending = { sessionId, ms, nonce };
}

/** Returns and clears the pending seek when it targets this session. */
export function consumeSeek(sessionId: string): PendingSeek | null {
  if (pending === null || pending.sessionId !== sessionId) return null;
  const seek = { ms: pending.ms, nonce: pending.nonce };
  pending = null;
  return seek;
}
