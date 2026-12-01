import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';
import { getSummaryAdapter } from '../src/modules/processing/summary-adapters.js';
import { ProviderStageError } from '../src/modules/processing/transcription-adapters.js';
import { IMAGE_SUMMARY_MAX_POINTS, resolveImageSummaryBlocks, resolveImageSummaryStyle } from '@voicenotes/domain';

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

  it('keeps note items a chatty model shaped like the poster’s points', async () => {
    const draft = await adapter.summarize(input('objectitems'));
    expect(draft.title).toBe('灯具选型确认会');
    expect(draft.blocks).toEqual([
      { type: 'heading', text: '概述' },
      { type: 'bullet', text: '米家超薄轨道灯已停产 — 工厂系统查无此款' },
      { type: 'bullet', text: '改用明装轨道方案 — 轨道厚5.8公分' },
      { type: 'heading', text: '价格' },
      { type: 'bullet', text: '灯具报价修正' },
    ]);
    // The junk-only section is dropped instead of shipping a bare heading.
    expect(draft.blocks.some((block) => block.text === '空章节')).toBe(false);
    expect(draft.imageSummary?.sections[0]?.items[0]).toEqual({
      text: '轨道灯停产',
      detail: '查无此款',
    });
  });

  it('fails with a named reason when no section item is usable', async () => {
    await expect(adapter.summarize(input('junkitems'))).rejects.toMatchObject({
      stageErrorCode: 'provider_malformed_response',
      message: 'Provider returned sections without a single usable item.',
    });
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

  it('enforces the budget even when a cancel signal is attached', async () => {
    // Regression: `input.signal ?? timeout` let the stage's cancel signal
    // displace the budget, so a slow provider was never timed out.
    const cancel = new AbortController();
    await expect(
      adapter.summarize({ ...input('slowtx'), timeoutMs: 300, signal: cancel.signal }),
    ).rejects.toMatchObject({ stageErrorCode: 'provider_timeout' });
  }, 15_000);

  it('exposes ProviderStageError as the failure boundary', async () => {
    try {
      await adapter.summarize(input('', 'bad-key'));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStageError);
    }
  });

  it('parses the poster layout, palette and stat tiles', async () => {
    const draft = await adapter.summarize(input());
    expect(draft.imageSummary).toEqual({
      headline: 'Meeting topic',
      layout: 'stack',
      palette: 'indigo',
      stats: [{ value: '2', label: 'Decisions' }],
      quotes: ["Let's begin the review"],
      actions: ['Confirm the release window', 'Draft the rollout checklist'],
      sections: [
        {
          heading: 'Overview',
          items: [
            { text: 'Team reviewed the pipeline', detail: 'Owner follow-ups recorded' },
            { text: 'Rollout checklist drafted', detail: 'Every item has an owner' },
          ],
        },
        {
          heading: 'Decisions',
          items: [{ text: 'Ship in the next release window', detail: 'No blockers raised' }],
        },
      ],
    });
  });

  it('steps the layout and palette away from the card already stored', async () => {
    const draft = await adapter.summarize({
      ...input(),
      previousPoster: {
        headline: 'Meeting topic',
        sections: [],
        layout: 'stack',
        palette: 'indigo',
      },
    });
    expect(draft.imageSummary?.layout).toBe('split');
    expect(draft.imageSummary?.palette).toBe('teal');
  });

  it('tells the model which card it is replacing', async () => {
    const draft = await adapter.summarize({
      ...input('echoterms'),
      previousPoster: {
        headline: 'Meeting topic',
        sections: [],
        layout: 'timeline',
        palette: 'amber',
      },
    });
    const prompt = draft.blocks.map((block) => block.text).join('\n');
    expect(prompt).toContain('layout "timeline"');
    expect(prompt).toContain('palette "amber"');
    expect(prompt).toContain('choose a different layout and a different palette');
  });

  it('drops unknown templates, malformed stat tiles and junk quote lines', async () => {
    const draft = await adapter.summarize(input('badposterstyle'));
    expect(draft.imageSummary?.layout).toBe('stack');
    expect(draft.imageSummary?.palette).toBe('indigo');
    expect(draft.imageSummary?.stats).toEqual([{ value: '42', label: 'budget' }]);
    // Non-strings are dropped and whitespace is collapsed.
    expect(draft.imageSummary?.quotes).toEqual(['ok quote', 'spaced out']);
    // Only the first four follow-ups survive.
    expect(draft.imageSummary?.actions).toEqual(['a1', 'a2', 'a3', 'a4']);
    // Bare strings are normalised to {text}, detail whitespace collapses, and
    // blank or non-object entries are dropped.
    expect(draft.imageSummary?.sections[0]?.items).toEqual([
      { text: 'plain string point' },
      { text: 'object point', detail: 'spaced detail' },
    ]);
  });
});

describe('resolveImageSummaryBlocks', () => {
  const section = (heading: string, items: string[]) => ({ heading, items });

  it('turns sections into the outline and the one-line points', () => {
    expect(
      resolveImageSummaryBlocks({
        sections: [section('Overview', ['a', 'b']), section('Decisions', ['c'])],
        quotes: ['q1'],
        actions: ['do it'],
      }),
    ).toEqual({
      outline: ['Overview', 'Decisions'],
      quotes: ['q1'],
      points: [{ text: 'a' }, { text: 'b' }, { text: 'c' }],
      actions: ['do it'],
    });
  });

  it('caps every block so a chatty transcript cannot overflow the card', () => {
    const blocks = resolveImageSummaryBlocks({
      sections: Array.from({ length: 8 }, (_, index) =>
        section(`Chapter ${index + 1}`, ['p1', 'p2']),
      ),
      quotes: ['q1', 'q2', 'q3'],
      actions: ['a1', 'a2', 'a3', 'a4', 'a5'],
    });
    expect(blocks.outline).toHaveLength(6);
    expect(blocks.points).toHaveLength(IMAGE_SUMMARY_MAX_POINTS);
    expect(blocks.quotes).toEqual(['q1', 'q2']);
    expect(blocks.actions).toHaveLength(4);
  });

  it('renders a row written before quotes and actions existed', () => {
    expect(resolveImageSummaryBlocks({ sections: [section('Overview', ['a'])] })).toEqual({
      outline: ['Overview'],
      quotes: [],
      points: [{ text: 'a' }],
      actions: [],
    });
  });
});

describe('resolveImageSummaryStyle', () => {
  it('keeps the model pick when the card would look different anyway', () => {
    expect(
      resolveImageSummaryStyle({ layout: 'timeline', palette: 'rose' }, { layout: 'stack', palette: 'indigo' }),
    ).toEqual({ layout: 'timeline', palette: 'rose' });
  });

  it('starts from the first template when nothing was asked or stored', () => {
    expect(resolveImageSummaryStyle({})).toEqual({ layout: 'stack', palette: 'indigo' });
  });

  it('steps forward when the model repeats the previous card', () => {
    expect(
      resolveImageSummaryStyle({ layout: 'split', palette: 'teal' }, { layout: 'split', palette: 'teal' }),
    ).toEqual({ layout: 'timeline', palette: 'amber' });
  });

  it('steps forward when the model asks for nothing but a card is stored', () => {
    expect(resolveImageSummaryStyle({}, { layout: 'spotlight', palette: 'rose' })).toEqual({
      layout: 'stack',
      palette: 'indigo',
    });
  });

  it('wraps around at the end of the cycle', () => {
    expect(
      resolveImageSummaryStyle({ layout: 'spotlight' }, { layout: 'spotlight', palette: 'rose' }),
    ).toEqual({ layout: 'stack', palette: 'indigo' });
  });
});
