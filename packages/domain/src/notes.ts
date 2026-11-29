import { z } from 'zod';

/** Structured note blocks: the editor-authoritative body format. */
export const NoteBlockSchema = z.object({
  type: z.enum(['heading', 'paragraph', 'bullet']),
  text: z.string().min(1).max(4000),
  level: z.number().int().min(1).max(3).optional(),
});
export type NoteBlock = z.infer<typeof NoteBlockSchema>;

export interface NoteDraft {
  title: string;
  blocks: NoteBlock[];
}

/** Poster-optimized summary content rendered as a shareable image card.
 * Deliberately terser than the note: the headline replaces the note title and
 * every item is one short line, so the card stays readable at a glance. */
/** One point on the card. `detail` is the optional second line the editorial
 * layouts print under it; rows written before it existed carry plain strings. */
export interface ImageSummaryPoint {
  text: string;
  detail?: string;
}

export interface ImageSummarySection {
  heading: string;
  items: Array<string | ImageSummaryPoint>;
}

/** Poster layout templates. The summary model picks one per generation and the
 * server steps the cycle away from the previous pick, so regenerating a card
 * always changes the way it is laid out. */
export const IMAGE_SUMMARY_LAYOUTS = ['stack', 'split', 'timeline', 'spotlight'] as const;
export type ImageSummaryLayout = (typeof IMAGE_SUMMARY_LAYOUTS)[number];

/** Accent palettes, rotated under the same rule as the layouts. */
export const IMAGE_SUMMARY_PALETTES = ['indigo', 'teal', 'amber', 'rose'] as const;
export type ImageSummaryPalette = (typeof IMAGE_SUMMARY_PALETTES)[number];

/** A big-number tile: a figure the transcript actually states, plus the few
 * words that name it. Only the layouts with a stat rail render these. */
export interface ImageSummaryStat {
  value: string;
  label: string;
}

export interface ImageSummaryDraft {
  headline: string;
  /** The discussion, chapter by chapter: the headings are the poster outline
   * and the items are its one-line points. */
  sections: ImageSummarySection[];
  /** Golden lines: verbatim transcript quotes, at most two. */
  quotes?: string[];
  /** Concrete follow-ups, at most four; empty when the discussion had none. */
  actions?: string[];
  stats?: ImageSummaryStat[];
  /** Resolved by the summarizer (see resolveImageSummaryStyle). Rows written
   * before the templates existed have neither field, so readers fall back. */
  layout?: ImageSummaryLayout;
  palette?: ImageSummaryPalette;
}

export interface ImageSummaryStyle {
  layout: ImageSummaryLayout;
  palette: ImageSummaryPalette;
}

function nextInCycle<T>(values: readonly T[], current: T | undefined): T {
  const index = current === undefined ? -1 : values.indexOf(current);
  return values[(index + 1) % values.length]!;
}

function stepAwayFrom<T>(values: readonly T[], asked: T | undefined, previous: T | undefined): T {
  if (asked !== undefined && asked !== previous) return asked;
  // Nothing asked, or the model repeated the previous card: step forward.
  return nextInCycle(values, asked ?? previous);
}

/**
 * Resolves the visual style a freshly generated poster renders with. The
 * model's pick wins unless it repeats the card already on screen — then the
 * cycle steps forward, so a regenerated card never looks like the one it
 * replaces even when the model ignores the instruction.
 */
export function resolveImageSummaryStyle(
  draft: Pick<ImageSummaryDraft, 'layout' | 'palette'>,
  previous?: Pick<ImageSummaryDraft, 'layout' | 'palette'> | null,
): ImageSummaryStyle {
  return {
    layout: stepAwayFrom(IMAGE_SUMMARY_LAYOUTS, draft.layout, previous?.layout),
    palette: stepAwayFrom(IMAGE_SUMMARY_PALETTES, draft.palette, previous?.palette),
  };
}

/** Recursive outline node for the auto-generated mind map. `tMs` anchors the
 * node in the recording (see attachMindMapTimestamps): the earliest transcript
 * window containing the label, the most similar one, or — when nothing
 * matches — a real segment start interpolated between the anchors around it. */
export interface MindMapNode {
  label: string;
  tMs?: number;
  children?: MindMapNode[];
}

export interface MindMapTimestampSource {
  text: string;
  startMs: number;
}

/** Bigram-containment score at or above which a paraphrased label anchors. */
const FUZZY_ANCHOR_THRESHOLD = 0.5;

/** A label may cover this many consecutive segments, so a phrase the speaker
 * spread over two or three utterances still anchors. */
const MAX_MATCH_WINDOW = 4;

/** Extra share of the label a window must contain per additional segment: a
 * wider window overlaps a label by accident more easily, so it has to carry
 * more of it (0.5 for one segment, 0.65 for two, 0.8 for three, 0.95 for four). */
const WINDOW_STRICTNESS = 0.15;

/** Case/punctuation-insensitive form used by both matchers, so "Q4 路线图"
 * matches "q4路线图?". */
function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

/** Unique character bigrams — the similarity unit for fuzzy anchoring. */
function charBigrams(value: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < value.length - 1; index += 1) grams.add(value.slice(index, index + 2));
  return grams;
}

/** Share of the label's bigrams present in a window; window-length-insensitive. */
function bigramContainment(labelGrams: Set<string>, into: Set<string>): number {
  if (labelGrams.size === 0) return 0;
  let hits = 0;
  for (const gram of labelGrams) if (into.has(gram)) hits += 1;
  return hits / labelGrams.size;
}

/** How far a window clears the bar for its width; negative means it does not.
 * An exact substring counts as full containment. */
function windowMargin(
  windowText: string,
  labelNorm: string,
  labelGrams: Set<string>,
  windowGrams: Set<string>,
  width: number,
  threshold = FUZZY_ANCHOR_THRESHOLD,
): number {
  const contained = windowText.includes(labelNorm)
    ? 1
    : bigramContainment(labelGrams, windowGrams);
  return contained - (threshold + WINDOW_STRICTNESS * (width - 1));
}

/** Citations need stronger evidence than a mind-map label: a heading or a two
 * word bullet otherwise overlaps unrelated speech often enough to anchor. */
const CITATION_ANCHOR_THRESHOLD = 0.75;

/**
 * The transcript moment a piece of text most likely came from, or null when no
 * window clears the bar. Same tiered matcher as the mind map (exact substring,
 * then character-bigram containment with a width-strictness bar) but WITHOUT
 * interpolation: a citation must never invent a moment it cannot support.
 */
export function findTextMoment(
  text: string,
  segments: MindMapTimestampSource[],
): number | null {
  const labelNorm = normalizeForMatch(text);
  if (labelNorm === '') return null;
  const labelGrams = charBigrams(labelNorm);
  if (labelGrams.size === 0) return null;

  const flat = [...segments]
    .sort((left, right) => left.startMs - right.startMs)
    .map((segment) => normalizeForMatch(segment.text));

  let best = { score: 0, index: -1 };
  for (let start = 0; start < flat.length; start += 1) {
    let windowText = '';
    for (let width = 1; width <= MAX_MATCH_WINDOW && start + width <= flat.length; width += 1) {
      windowText += flat[start + width - 1]!;
      const margin = windowMargin(
        windowText,
        labelNorm,
        labelGrams,
        charBigrams(windowText),
        width,
        CITATION_ANCHOR_THRESHOLD,
      );
      // Strictly greater keeps the earliest, tightest window.
      if (margin > best.score) best = { score: margin, index: start };
    }
  }
  if (best.index < 0) return null;
  return segments.slice().sort((left, right) => left.startMs - right.startMs)[best.index]?.startMs ?? null;
}

/**
 * Anchors outline nodes to the recording with a tiered, purely mechanical
 * matcher (no LLM guesswork), so every timestamp is a real segment start:
 * 1. exact — the label appears verbatim (after normalization) in a window of
 *    one to MAX_MATCH_WINDOW consecutive segments, so a phrase that crosses an
 *    utterance boundary still matches;
 * 2. fuzzy — the largest character-bigram containment of the label across
 *    those windows, above a bar that rises with the window width (see
 *    WINDOW_STRICTNESS); ties break to the earliest window, then to the
 *    tightest one. This anchors paraphrased labels like "季度路线图" against
 *    "…过一下季度的路线图安排";
 * 3. interpolate — nodes nothing matched are spread over the real segments
 *    between the anchored nodes around them in outline order, so a run of
 *    unmatched siblings keeps distinct, increasing times instead of collapsing
 *    onto one timestamp.
 * Normalization strips whitespace/punctuation/symbols and lowercases, so
 * "Q4 路线图" matches "q4路线图?".
 */
export function attachMindMapTimestamps(
  node: MindMapNode,
  segments: MindMapTimestampSource[],
): MindMapNode {
  // Timeline order: interpolation steps through these indexes, so an index has
  // to be a point in time.
  const flat = [...segments]
    .sort((left, right) => left.startMs - right.startMs)
    .map((segment) => ({ startMs: segment.startMs, norm: normalizeForMatch(segment.text) }));

  // Outline (pre-)order decides where an unanchored node lands: it is a point
  // between the resolved nodes around it in the outline, not in time.
  const nodes: MindMapNode[] = [];
  const collect = (current: MindMapNode): void => {
    nodes.push(current);
    current.children?.forEach(collect);
  };
  collect(node);
  const labels = nodes.map((current) => {
    const norm = normalizeForMatch(current.label);
    return { norm, grams: charBigrams(norm) };
  });
  const best = nodes.map(() => ({ score: 0, index: -1 }));

  // One pass over every window instead of one pass per label: the window text
  // is built once and each label only pays for its containment lookup.
  for (let start = 0; start < flat.length; start += 1) {
    let text = '';
    for (let width = 1; width <= MAX_MATCH_WINDOW && start + width <= flat.length; width += 1) {
      text += flat[start + width - 1]!.norm;
      const windowGrams = charBigrams(text);
      for (let label = 0; label < labels.length; label += 1) {
        const { norm, grams } = labels[label]!;
        // A one-character label is too weak a signal to anchor anywhere.
        if (grams.size === 0) continue;
        // Widen the window only as far as the evidence justifies: the score is the
        // label share above that width's bar, so a tight window beats a wide one
        // that merely reaches the same overlap.
        const margin = windowMargin(text, norm, grams, windowGrams, width);
        if (margin < 0) continue;
        // Strictly greater keeps the earliest start, and within one start the
        // tightest window, because starts then widths are visited in that order.
        if (margin > best[label]!.score) {
          best[label]!.score = margin;
          best[label]!.index = start;
        }
      }
    }
  }

  const positions = best.map((entry) => entry.index);
  const lastIndex = flat.length - 1;
  let cursor = 0;
  while (cursor < positions.length) {
    if (positions[cursor]! >= 0) {
      cursor += 1;
      continue;
    }
    let end = cursor;
    while (end < positions.length && positions[end]! < 0) end += 1;
    const previous = cursor > 0 ? positions[cursor - 1]! : -1;
    const next = end < positions.length ? positions[end]! : flat.length;
    // Stay strictly inside the neighbours wherever the segments leave room;
    // otherwise the gap is genuinely too small and the whole run shares a start.
    const lower = Math.max(0, previous + 1);
    const upper = Math.min(lastIndex, next - 1);
    const count = end - cursor;
    for (let offset = 0; offset < count; offset += 1) {
      if (lower > upper) {
        positions[cursor + offset] = Math.min(Math.max(previous, 0), lastIndex);
      } else if (count === 1) {
        positions[cursor + offset] = lower + Math.round((upper - lower) / 2);
      } else {
        positions[cursor + offset] = lower + Math.round(((upper - lower) * offset) / (count - 1));
      }
    }
    cursor = end;
  }

  // Clone in the same pre-order the positions were collected in.
  let visited = 0;
  const build = (current: MindMapNode): MindMapNode => {
    const position = positions[visited]!;
    visited += 1;
    const children = current.children?.map(build);
    const anchored: MindMapNode = { label: current.label };
    const segment = flat[position];
    if (segment) anchored.tMs = segment.startMs;
    if (children) anchored.children = children;
    return anchored;
  };
  return build(node);
}

export interface MindMapDraft {
  root: MindMapNode;
}
/** SummaryProvider capability: transcript text in, structured note out. */
export interface SummarizeInput {
  transcriptText: string;
  noteLanguage: string | null;
  /** Workspace terminology (newline-separated hotwords) to spell consistently. */
  workspaceTerms?: string;
  /** The card already stored for this session, if any: its layout and palette
   * must not repeat (see resolveImageSummaryStyle). */
  previousPoster?: ImageSummaryDraft | null;
  model: string;
  baseUrl: string;
  credential: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** A speaker name the model inferred from the transcript text. `label` is the
 * provider's diarization label ("spk_0") exactly as it appears in the
 * transcript; `name` is the human name (or clear role) the text supports. */
export interface SpeakerNameGuess {
  label: string;
  name: string;
}

/** Everything one summary call yields: the note draft, plus the optional
 * outline, poster and speaker names the model could infer from the same text. */
export interface SummaryResult extends NoteDraft {
  mindMap?: MindMapDraft;
  imageSummary?: ImageSummaryDraft;
  speakerNames?: SpeakerNameGuess[];
}

export interface SummaryAdapter {
  provider: string;
  /** The mind map and speaker names ride along when the provider returns them. */
  summarize(input: SummarizeInput): Promise<SummaryResult>;
}

/** Renders blocks to the markdown and plaintext projections. */
export function projectNote(blocks: NoteBlock[]): { markdown: string; plaintext: string } {
  const markdownLines: string[] = [];
  const plaintextLines: string[] = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      markdownLines.push(`${'#'.repeat(block.level ?? 2)} ${block.text}`);
      plaintextLines.push(block.text);
    } else if (block.type === 'bullet') {
      markdownLines.push(`- ${block.text}`);
      plaintextLines.push(`• ${block.text}`);
    } else {
      markdownLines.push(block.text);
      plaintextLines.push(block.text);
    }
    plaintextLines.push('');
  }
  return { markdown: markdownLines.join('\n\n'), plaintext: plaintextLines.join('\n').trim() };
}
