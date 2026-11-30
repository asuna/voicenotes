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

/**
 * A short, safe diagnostic for a failed provider fetch: the underlying error
 * code (ECONNRESET, ENOTFOUND, UND_ERR_SOCKET, ...) or a trimmed message.
 * Request bodies, headers and credentials never appear here.
 */
export function networkErrorDetail(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
  if (cause && typeof cause.code === 'string' && cause.code !== '') return cause.code.slice(0, 60);
  const message = (error as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim() !== '') return message.trim().slice(0, 120);
  if (cause && typeof cause.message === 'string' && cause.message.trim() !== '') {
    return cause.message.trim().slice(0, 120);
  }
  return undefined;
}

/**
 * Opt-in diagnostics for provider calls (`VN_DEBUG_PROVIDER=true`).
 *
 * A provider body can carry user content — a summary draft, a transcript, an
 * answer — so an excerpt is written to the process log only, and only while the
 * switch is on. Nothing here is ever copied into an attempt summary, a stage
 * error, a notification or the UI; `ProviderStageError` owns that contract.
 * Credentials are redacted and the excerpt is bounded, so one failure stays one
 * greppable line.
 */
const DEBUG_EXCERPT_LIMIT = 2_000;

/** Query parameters whose value is a secret (Azure-style signed endpoints). */
const SENSITIVE_QUERY = /(key|token|secret|sig|password|credential)/i;

export interface ProviderCall {
  /** Which pipeline made the call: summary, transcription, embedding, ask, validation. */
  operation: string;
  provider?: string;
  model?: string;
}

/**
 * The switch as the API and the worker process see it. The instance setting
 * wins; `null` (or no setting row yet) falls back to the environment, so a
 * deployment can enable diagnostics without saving anything.
 */
let debugSetting: boolean | null = null;
let debugReader: (() => Promise<boolean | null>) | null = null;
let debugTimer: ReturnType<typeof setInterval> | null = null;

/** The environment fallback on its own, ignoring whatever the instance says. */
export function providerDebugEnvEnabled(): boolean {
  return process.env.VN_DEBUG_PROVIDER === 'true';
}

export function providerDebugEnabled(): boolean {
  return debugSetting ?? providerDebugEnvEnabled();
}

/**
 * Re-reads the instance setting. Called by the ops route right after a save so
 * the API process obeys the switch immediately; the timer keeps it in step with
 * a save made from another process. A failed read keeps the previous value — a
 * diagnostic switch must never take provider calls down with it.
 */
export async function refreshProviderDebugSetting(): Promise<boolean> {
  if (debugReader) {
    try {
      debugSetting = await debugReader();
    } catch {
      // Keep the last known value.
    }
  }
  return providerDebugEnabled();
}

/**
 * Wires the in-process switch to a reader (the instance settings row) and
 * refreshes it on a timer, so a System Administrator can turn provider
 * diagnostics on from the ops page without restarting either process. Returns a
 * disposer that drops the timer and the cached value.
 */
export function installProviderDebugSetting(
  read: () => Promise<boolean | null>,
  intervalMs = 5_000,
): () => void {
  debugReader = read;
  if (debugTimer) clearInterval(debugTimer);
  void refreshProviderDebugSetting();
  debugTimer = setInterval(() => {
    void refreshProviderDebugSetting();
  }, Math.max(1_000, intervalMs));
  // Housekeeping must not hold the process open on shutdown.
  debugTimer.unref();
  return () => {
    if (debugTimer) clearInterval(debugTimer);
    debugTimer = null;
    debugReader = null;
    debugSetting = null;
  };
}

/** The endpoint, minus secret query values, so a log line can be pasted. */
export function diagnosticUrl(raw: string): string {
  try {
    const url = new URL(raw);
    for (const name of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY.test(name)) url.searchParams.set(name, 'redacted');
    }
    return url.toString();
  } catch {
    return raw.slice(0, 300);
  }
}

/** Strips anything key-shaped a provider might echo back in an error body. */
export function redactProviderText(text: string): string {
  return text
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(
      /("(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|secret|password)"\s*:\s*")[^"]{4,}"/gi,
      '$1[REDACTED]"',
    );
}

/** One flattened, redacted, length-capped line suitable for a JSON log field. */
export function providerBodyExcerpt(text: string, limit = DEBUG_EXCERPT_LIMIT): string {
  const flat = redactProviderText(text).replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}… [${flat.length} chars]` : flat;
}

function providerLog(event: string, call: ProviderCall, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, at: new Date().toISOString(), ...call, ...fields }));
}

/** Logs a provider body whose shape the integration could not read. */
export function logProviderBody(event: string, call: ProviderCall, body: unknown): void {
  if (!providerDebugEnabled()) return;
  let text: string;
  try {
    text = typeof body === 'string' ? body : (JSON.stringify(body) ?? String(body));
  } catch {
    text = '[unserializable body]';
  }
  providerLog(event, call, { excerpt: providerBodyExcerpt(text) });
}

async function responseExcerpt(response: Response): Promise<string | undefined> {
  // A declared size far past the excerpt budget is reported, not buffered: an
  // error page or a proxied HTML dump must not cost memory while debugging.
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > DEBUG_EXCERPT_LIMIT * 8) {
    return `[body omitted: ${declared} bytes]`;
  }
  try {
    // Cloning keeps the caller's body readable; only failure bodies are copied,
    // so a 2xx stream (SSE) is never buffered.
    return providerBodyExcerpt(await response.clone().text());
  } catch {
    return undefined;
  }
}

/** Outcome of reading a provider JSON body: parsed, or unreadable (already logged). */
export type ProviderJson =
  | { readonly readable: true; readonly body: unknown }
  | { readonly readable: false };

/**
 * Reads a provider JSON body and keeps the raw text when it is not JSON, so the
 * one failure a status code cannot explain still shows its snippet. A read the
 * budget or a cancel aborts keeps throwing, so the caller maps it to a timeout
 * instead of a malformed response.
 */
export async function readProviderJson(
  response: Response,
  call: ProviderCall,
  event = 'provider_body_unreadable',
): Promise<ProviderJson> {
  const raw = await response.text();
  try {
    return { readable: true, body: JSON.parse(raw) as unknown };
  } catch {
    logProviderBody(event, call, raw);
    return { readable: false };
  }
}

/**
 * `fetch` with a diagnostic line when `VN_DEBUG_PROVIDER` is on: the endpoint,
 * status, elapsed time and — for a failed response — the provider's own error
 * body, which is what "the provider returned an error" usually needs in order
 * to be actionable. Off by default it is a plain `fetch`.
 */
export async function providerFetch(
  call: ProviderCall,
  url: string,
  init: RequestInit,
): Promise<Response> {
  if (!providerDebugEnabled()) return fetch(url, init);
  const target = diagnosticUrl(url);
  const startedAt = performance.now();
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    providerLog('provider_call_failed', call, {
      url: target,
      error: isAbortError(error) ? 'aborted' : (networkErrorDetail(error) ?? 'unknown'),
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    throw error;
  }
  const elapsedMs = Math.round(performance.now() - startedAt);
  if (response.ok) {
    providerLog('provider_response_ok', call, { url: target, status: response.status, elapsedMs });
    return response;
  }
  providerLog('provider_response_error', call, {
    url: target,
    status: response.status,
    elapsedMs,
    excerpt: await responseExcerpt(response),
  });
  return response;
}
