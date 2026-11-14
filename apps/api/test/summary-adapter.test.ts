import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { getSummaryAdapter } from '../src/modules/processing/summary-adapters.js';
import { ProviderStageError } from '../src/modules/processing/transcription-adapters.js';

let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

describe('OpenAI summary adapter contract', () => {
  const adapter = getSummaryAdapter('openai')!;
  const input = (scenario = '', credential = 'good-key') => ({
    transcriptText: '[spk_0] Good morning everyone.',
    noteLanguage: null,
    model: 'gpt-4o-mini',
    baseUrl: `${harness.mockProviders.baseUrl}${scenario ? `/${scenario}` : ''}/openai/v1`,
    credential,
    timeoutMs: 3_000,
  });

  it('parses the structured note draft from chat completions', async () => {
    const draft = await adapter.summarize(input());
    expect(draft.title).toBe('Meeting Notes');
    expect(draft.blocks[0]).toMatchObject({ type: 'heading', text: 'Overview' });
    expect(draft.blocks[1]).toMatchObject({ type: 'bullet' });
    expect(draft.mindMap?.root.label).toBe('Meeting topic');
    expect(draft.mindMap?.root.children?.map((child) => child.label)).toEqual(['Overview', 'Action Items']);
  });

  it('keeps the usable speaker guesses and drops duplicates or malformed ones', async () => {
    const draft = await adapter.summarize(input('messyspeakers'));
    expect(draft.speakerNames).toEqual([
      { label: 'spk_0', name: 'Alex Chen' },
      { label: 'spk_1', name: 'Robin' },
    ]);
  });

  it('puts the workspace terms in front of the transcript', async () => {
    const draft = await adapter.summarize({ ...input('echoterms'), workspaceTerms: 'VoiceNotes\n张伟' });
    const prompt = draft.blocks.map((block) => block.text).join('\n');
    expect(prompt).toContain('Workspace terms');
    expect(prompt).toContain('VoiceNotes, 张伟');
    expect(prompt).toContain('Transcript:');
    expect(prompt.indexOf('Workspace terms')).toBeLessThan(prompt.indexOf('Transcript:'));
  });

  it('omits the terms line when the workspace has none', async () => {
    const draft = await adapter.summarize(input('echoterms'));
    const prompt = draft.blocks.map((block) => block.text).join('\n');
    expect(prompt).not.toContain('Workspace terms');
    expect(prompt).toContain('Transcript:');
  });

  it('returns the speaker guesses with the draft', async () => {
    const draft = await adapter.summarize(input());
    expect(draft.speakerNames).toEqual([
      { label: 'spk_0', name: 'Alex Chen' },
      { label: 'spk_1', name: 'Robin' },
    ]);
  });

  it('maps auth failure, rate limiting, timeout, and malformed shapes to safe codes', async () => {
    await expect(adapter.summarize(input('', 'bad-key'))).rejects.toMatchObject({
      stageErrorCode: 'provider_auth_failed',
    });
    await expect(adapter.summarize(input('ratelimited'))).rejects.toMatchObject({
      stageErrorCode: 'provider_rate_limited',
    });
    await expect(adapter.summarize(input('slowtx'))).rejects.toMatchObject({
      stageErrorCode: 'provider_timeout',
    });
    await expect(adapter.summarize(input('malformed'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
    await expect(adapter.summarize(input('wrongshape'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
    });
  }, 30_000);

  it('exposes ProviderStageError as the failure boundary', async () => {
    try {
      await adapter.summarize(input('', 'bad-key'));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStageError);
    }
  });
});
