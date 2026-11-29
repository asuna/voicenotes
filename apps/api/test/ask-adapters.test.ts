import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { streamChatAnswer } from '../src/modules/ask/ask-adapters.js';

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

function streamInput(scenario: string, overrides: { timeoutMs: number; idleTimeoutMs?: number }) {
  return {
    model: 'gpt-4o-mini',
    baseUrl: `${harness.mockProviders.baseUrl}/${scenario}/openai/v1`,
    credential: 'good-key',
    messages: [{ role: 'user' as const, content: 'What did the team review?' }],
    ...overrides,
  };
}

/**
 * A streamed answer has two budgets: a hard cap on the whole response and an
 * idle guard that re-arms on every real delta, so keep-alive comments alone
 * cannot hold a stalled answer open forever.
 */
describe('streamChatAnswer budgets', () => {
  it('streams deltas while the provider keeps answering', async () => {
    const deltas: string[] = [];
    await streamChatAnswer(streamInput('', { timeoutMs: 5_000, idleTimeoutMs: 1_000 }), (text) => {
      deltas.push(text);
    });
    expect(deltas.join('')).toBe('This is the mock answer. [1] [2]');
  });

  it('aborts a stalled answer that only sends keep-alives', async () => {
    const deltas: string[] = [];
    await expect(
      streamChatAnswer(streamInput('askstall', { timeoutMs: 10_000, idleTimeoutMs: 300 }), (text) => {
        deltas.push(text);
      }),
    ).rejects.toMatchObject({
      stageErrorCode: 'provider_timeout',
      message: 'Provider stopped streaming.',
    });
    expect(deltas.join('')).toBe('partial ');
  }, 15_000);

  it('stops at the total budget even when deltas keep arriving', async () => {
    const started = Date.now();
    await expect(
      streamChatAnswer(streamInput('askstall', { timeoutMs: 400, idleTimeoutMs: 10_000 }), () => undefined),
    ).rejects.toMatchObject({ stageErrorCode: 'provider_timeout' });
    expect(Date.now() - started).toBeLessThan(9_000);
  }, 15_000);
});
