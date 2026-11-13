/**
 * Seek requests between mind-map nodes and the recording player.
 *
 * There is one player per session detail page and it stays mounted across tab
 * switches, so a jump is a live pub/sub: the mind map publishes a seek for its
 * session and the player applies it immediately — the playhead moves even
 * while the user is on the mind-map tab, before the transcript tab renders.
 */
type SeekListener = (ms: number) => void;

const listeners = new Map<string, Set<SeekListener>>();

export function requestSeek(sessionId: string, ms: number): void {
  for (const listener of listeners.get(sessionId) ?? []) listener(ms);
}

/** Registers a seek listener; returns an unsubscribe function. */
export function subscribeSeek(sessionId: string, listener: SeekListener): () => void {
  let set = listeners.get(sessionId);
  if (!set) {
    set = new Set();
    listeners.set(sessionId, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(sessionId);
  };
}
