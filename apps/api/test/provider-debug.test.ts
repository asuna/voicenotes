import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startMockProviderServer, type MockProviderServer } from '@voicenotes/testing';
import {
  diagnosticUrl,
  installProviderDebugSetting,
  providerBodyExcerpt,
  providerDebugEnabled,
  providerFetch,
  readProviderJson,
  redactProviderText,
  refreshProviderDebugSetting,
} from '../src/lib/provider-call.js';
import { streamChatAnswer } from '../src/modules/ask/ask-adapters.js';
import { getSummaryAdapter } from '../src/modules/processing/summary-adapters.js';

/**
 * Diagnostics are opt-in and stay out of the product surface: a provider body
 * can carry user content, so the excerpt exists only in the process log, and
 * only while VN_DEBUG_PROVIDER is on. These tests pin both halves — the shape
 * of what gets logged, and the fact that nothing is logged by default.
 */
let providers: MockProviderServer;

beforeAll(async () => {
  providers = await startMockProviderServer();
});

afterAll(async () => {
  await providers.close();
});

beforeEach(() => {
  delete process.env.VN_DEBUG_PROVIDER;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.VN_DEBUG_PROVIDER;
});

function captureLog(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  return lines;
}

function debugLines(lines: string[]): Array<Record<string, unknown>> {
  return lines
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Record<string, unknown> => entry?.event !== undefined);
}

describe('provider debug helpers', () => {
  it('stays off unless VN_DEBUG_PROVIDER is literally true', () => {
    expect(providerDebugEnabled()).toBe(false);
    process.env.VN_DEBUG_PROVIDER = '1';
    expect(providerDebugEnabled()).toBe(false);
    process.env.VN_DEBUG_PROVIDER = 'true';
    expect(providerDebugEnabled()).toBe(true);
  });

  it('lets the instance setting override the environment, and gives it back', async () => {
    process.env.VN_DEBUG_PROVIDER = 'false';
    let setting: boolean | null = true;
    // What the API and worker install: a reader plus a refresh timer.
    const dispose = installProviderDebugSetting(async () => setting, 60_000);
    try {
      await refreshProviderDebugSetting();
      expect(providerDebugEnabled()).toBe(true);

      setting = false;
      await refreshProviderDebugSetting();
      expect(providerDebugEnabled()).toBe(false);

      // null = no stored switch, so the environment decides again.
      setting = null;
      await refreshProviderDebugSetting();
      expect(providerDebugEnabled()).toBe(false);
      process.env.VN_DEBUG_PROVIDER = 'true';
      expect(providerDebugEnabled()).toBe(true);
    } finally {
      dispose();
    }
    expect(providerDebugEnabled()).toBe(true);
    delete process.env.VN_DEBUG_PROVIDER;
    expect(providerDebugEnabled()).toBe(false);
  });

  it('redacts key-shaped strings a provider might echo back', () => {
    const body = JSON.stringify({
      error: { message: 'bad key sk-abcdefghijklmnop and Bearer abcdefghijklmnop' },
      api_key: 'plain-secret-value',
      authorization: 'Bearer another-secret',
    });
    const redacted = redactProviderText(body);
    expect(redacted).not.toContain('sk-abcdefghijklmnop');
    expect(redacted).not.toContain('abcdefghijklmnop');
    expect(redacted).not.toContain('plain-secret-value');
    expect(redacted).not.toContain('another-secret');
    expect(redacted).toContain('[REDACTED_KEY]');
    expect(redacted).toContain('[REDACTED]');
  });

  it('keeps the endpoint but masks a signed query value', () => {
    expect(diagnosticUrl('https://eastus.api.cognitive.microsoft.com/x?sig=abc&api-version=1')).toBe(
      'https://eastus.api.cognitive.microsoft.com/x?sig=redacted&api-version=1',
    );
  });

  it('flattens and caps the excerpt so one failure stays one log line', () => {
    const excerpt = providerBodyExcerpt(`${'a'.repeat(50)}\n\n  ${'b'.repeat(50)}`, 40);
    expect(excerpt.startsWith('a'.repeat(40))).toBe(true);
    // Whitespace collapses to one space, so the reported length is the flattened one.
    expect(excerpt).toMatch(/^a{40}… \[\d+ chars\]$/);
    expect(excerpt).not.toContain('\n');
  });
});

describe('providerFetch diagnostics', () => {
  it('logs the provider error body and leaves the response readable', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();

    const response = await providerFetch(
      { operation: 'summary', provider: 'openai-compatible', model: 'gpt-4o-mini' },
      `${providers.baseUrl}/ratelimited/openai/v1/chat/completions`,
      {
        method: 'POST',
        headers: { authorization: 'Bearer good-key', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [] }),
      },
    );

    expect(response.status).toBe(429);
    // The caller still owns the body after the diagnostic copy.
    expect(await response.json()).toMatchObject({ error: { message: 'rate limited' } });

    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_response_error');
    expect(entry).toMatchObject({
      event: 'provider_response_error',
      operation: 'summary',
      provider: 'openai-compatible',
      model: 'gpt-4o-mini',
      status: 429,
    });
    expect(String(entry?.excerpt)).toContain('rate limited');
    expect(String(entry?.url)).toContain('/ratelimited/openai/v1/chat/completions');
  });

  it('logs a successful call without buffering its body', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();

    const response = await providerFetch(
      { operation: 'embedding', provider: 'openai', model: 'text-embedding-3-small' },
      `${providers.baseUrl}/openai/v1/models`,
      { headers: { authorization: 'Bearer good-key' } },
    );

    expect(response.status).toBe(200);
    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_response_ok');
    expect(entry).toMatchObject({ status: 200, provider: 'openai' });
    expect(entry?.excerpt).toBeUndefined();
  });

  it('writes nothing when the switch is off', async () => {
    const lines = captureLog();

    await providerFetch({ operation: 'summary' }, `${providers.baseUrl}/ratelimited/openai/v1/models`, {
      headers: { authorization: 'Bearer good-key' },
    });

    expect(debugLines(lines)).toEqual([]);
  });

  it('reports a huge declared body instead of buffering it', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('x', {
          status: 502,
          headers: { 'content-type': 'text/html', 'content-length': '4000000' },
        }),
      ),
    );

    const response = await providerFetch(
      { operation: 'validation', provider: 'openai' },
      'https://example.test/v1/models',
      {},
    );
    vi.unstubAllGlobals();

    expect(response.status).toBe(502);
    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_response_error');
    expect(String(entry?.excerpt)).toBe('[body omitted: 4000000 bytes]');
  });

  it('keeps the raw text of a body that is not JSON', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();

    const response = await fetch(`${providers.baseUrl}/malformed/openai/v1/models`, {
      headers: { authorization: 'Bearer good-key' },
    });
    const parsed = await readProviderJson(response, { operation: 'validation', provider: 'openai' });

    expect(parsed.readable).toBe(false);
    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_body_unreadable');
    expect(String(entry?.excerpt)).toContain('this is not json');
  });
});

describe('pipeline diagnostics', () => {
  it('names the provider body behind a failed Ask AI call', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();

    await expect(
      streamChatAnswer(
        {
          model: 'gpt-4o-mini',
          baseUrl: `${providers.baseUrl}/ratelimited/openai/v1`,
          credential: 'good-key',
          messages: [{ role: 'user', content: 'What did the team review?' }],
          timeoutMs: 5_000,
        },
        () => undefined,
      ),
    ).rejects.toMatchObject({ stageErrorCode: 'provider_rate_limited' });

    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_response_error');
    expect(entry).toMatchObject({ operation: 'ask', status: 429, model: 'gpt-4o-mini' });
    expect(String(entry?.excerpt)).toContain('rate limited');
  });

  it('keeps the provider body out of the user-facing error', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    captureLog();

    const failure = await streamChatAnswer(
      {
        model: 'gpt-4o-mini',
        baseUrl: `${providers.baseUrl}/ratelimited/openai/v1`,
        credential: 'good-key',
        messages: [{ role: 'user', content: 'What did the team review?' }],
        timeoutMs: 5_000,
      },
      () => undefined,
    ).catch((error: unknown) => error as { message?: string; detail?: string });

    expect(failure?.message).toBe('Provider is rate limiting requests.');
    expect(failure?.detail).toBeUndefined();
  });

  it('logs the model content behind an unusable 200 answer, and names the gap', async () => {
    process.env.VN_DEBUG_PROVIDER = 'true';
    const lines = captureLog();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"title":"Only a title"}' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    const adapter = getSummaryAdapter('openai-compatible');
    const failure = await adapter!
      .summarize({
        transcriptText: 'Good morning everyone.',
        noteLanguage: null,
        model: 'gpt-4o-mini',
        baseUrl: 'https://example.test/v1',
        credential: 'sk-test-key-1234',
        timeoutMs: 5_000,
      })
      .catch((error: unknown) => error as { message?: string; detail?: string });
    vi.unstubAllGlobals();

    // The status was 200: only the content can say what went wrong.
    expect(failure?.message).toBe('Provider returned a response without a title or sections.');
    expect(failure?.detail).toBe('title=string, sections=missing');
    const [entry] = debugLines(lines).filter((line) => line.event === 'provider_body_unexpected');
    expect(String(entry?.excerpt)).toContain('Only a title');
    expect(lines.join('\n')).not.toContain('sk-test-key-1234');
  });
});
