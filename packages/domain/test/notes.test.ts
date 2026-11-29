import { describe, expect, it } from 'vitest';
import { attachMindMapTimestamps, findTextMoment } from '../src/index.js';

const segments = [
  { text: ' Good morning everyone.', startMs: 0 },
  { text: " Let's begin the review.", startMs: 2_000 },
  { text: ' We will ship the rollout checklist next week.', startMs: 4_500 },
];

/** Both matchers share one tiered, purely mechanical anchor search. */
describe('findTextMoment', () => {
  it('anchors a verbatim quote at its segment start', () => {
    expect(findTextMoment('begin the review', segments)).toBe(2_000);
  });

  it('anchors a phrase that crosses a segment boundary', () => {
    expect(findTextMoment('begin the review we will ship', segments)).toBe(2_000);
  });

  it('anchors a paraphrase through bigram containment', () => {
    expect(findTextMoment('ship rollout checklist next week', segments)).toBe(4_500);
  });

  it('ignores case, punctuation and spacing', () => {
    expect(findTextMoment('SHIP, the rollout-checklist', segments)).toBe(4_500);
  });

  it('never invents a moment it cannot support', () => {
    expect(findTextMoment('完全不同的一段内容', segments)).toBeNull();
    expect(findTextMoment('', segments)).toBeNull();
    expect(findTextMoment('review', [])).toBeNull();
  });

  it('keeps the mind-map matcher on the same helpers', () => {
    const anchored = attachMindMapTimestamps(
      { label: 'ship the rollout checklist', children: [{ label: 'begin the review' }] },
      segments,
    );
    expect(anchored.tMs).toBe(4_500);
    expect(anchored.children?.[0]?.tMs).toBe(2_000);
  });
});
