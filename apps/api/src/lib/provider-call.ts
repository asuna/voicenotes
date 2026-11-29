/**
 * Signals for provider calls. A call has two independent reasons to abort — the
 * caller cancelling the stage and the budget running out — and `fetch` only
 * takes one signal, so they are combined instead of one shadowing the other.
 *
 * `AbortSignal.timeout` covers the response body as well (the signal stays
 * wired to the stream) and needs no `clearTimeout`: it cleans up after itself.
 */
export function providerSignal(timeoutMs: number, cancel?: AbortSignal | null): AbortSignal {
  const budget = AbortSignal.timeout(Math.max(1, Math.round(timeoutMs)));
  if (!cancel) return budget;
  // An already-aborted cancel signal makes the combined signal aborted at once.
  return AbortSignal.any([cancel, budget]);
}

/**
 * Whether a thrown value is the abort a timeout or cancel produces. `fetch`
 * rejects with a DOMException, which is not an `Error` instance, and
 * `AbortSignal.timeout` aborts with the name `TimeoutError`.
 */
export function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}
