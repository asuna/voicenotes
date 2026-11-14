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

/** Recursive outline node for the auto-generated mind map. `tMs` anchors the
 * node in the recording (see attachMindMapTimestamps): the earliest transcript
 * segment containing the label, the most similar one, or the nearest earlier
 * anchor. */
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

/**
 * Anchors outline nodes to the recording with a tiered, purely mechanical
 * matcher (no LLM guesswork), so every timestamp is a real segment start:
 * 1. exact — the earliest transcript segment whose normalized text contains
 *    the normalized label;
 * 2. fuzzy — the segment with the highest character-bigram containment of the
 *    label (ties break to the earliest segment), which anchors paraphrased
 *    labels like "季度路线图" against "…过一下季度的路线图安排";
 * 3. inherit — the nearest earlier anchor (previous sibling, else the parent;
 *    the root falls back to the first segment), so when the transcript has
 *    segments every node links somewhere.
 * Normalization strips whitespace/punctuation/symbols and lowercases, so
 * "Q4 路线图" matches "q4路线图?".
 */
export function attachMindMapTimestamps(
  node: MindMapNode,
  segments: MindMapTimestampSource[],
): MindMapNode {
  const normalize = (value: string): string =>
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, '');
  const flat = segments.map((segment) => ({ startMs: segment.startMs, norm: normalize(segment.text) }));
  /** Unique character bigrams — the similarity unit for fuzzy anchoring. */
  const bigrams = (value: string): Set<string> => {
    const grams = new Set<string>();
    for (let index = 0; index < value.length - 1; index += 1) grams.add(value.slice(index, index + 2));
    return grams;
  };

  /** Share of the label's bigrams present in a segment; segment-length-insensitive. */
  const containment = (labelGrams: Set<string>, into: Set<string>): number => {
    if (labelGrams.size === 0) return 0;
    let hits = 0;
    for (const gram of labelGrams) if (into.has(gram)) hits += 1;
    return hits / labelGrams.size;
  };

  const segmentGrams = flat.map((segment) => bigrams(segment.norm));
  const match = (label: string): number | undefined => {
    const norm = normalize(label);
    if (norm.length < 2) return undefined;
    const grams = bigrams(norm);
    let exactBest: number | undefined;
    let fuzzyBest: number | undefined;
    let fuzzyBestScore = 0;
    for (let index = 0; index < flat.length; index += 1) {
      const segment = flat[index]!;
      if (segment.norm.includes(norm) && (exactBest === undefined || segment.startMs < exactBest)) {
        exactBest = segment.startMs;
      }
      // Higher bigram containment wins; the strict > keeps the earliest
      // segment among equal scores.
      const score = containment(grams, segmentGrams[index]!);
      if (score >= FUZZY_ANCHOR_THRESHOLD && score > fuzzyBestScore) {
        fuzzyBest = segment.startMs;
        fuzzyBestScore = score;
      }
    }
    return exactBest ?? fuzzyBest;
  };

  // Depth-first walk: every node resolves to exact → fuzzy → nearest earlier
  // anchor (previous sibling, else the parent; the root falls back to the
  // first segment), so the whole outline links into the recording.
  const walk = (
    current: MindMapNode,
    fallbackMs: number | undefined,
  ): { node: MindMapNode; tMs: number | undefined } => {
    const tMs = match(current.label) ?? fallbackMs;
    let childFallback = tMs;
    const children = current.children?.map((child) => {
      const result = walk(child, childFallback);
      childFallback = result.tMs;
      return result.node;
    });
    return {
      node: {
        label: current.label,
        ...(tMs !== undefined ? { tMs } : {}),
        ...(children ? { children } : {}),
      },
      tMs,
    };
  };
  const rootFallback = flat.length > 0 ? Math.min(...flat.map((segment) => segment.startMs)) : undefined;
  return walk(node, rootFallback).node;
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
 * outline and the speaker names the model could infer from the same text. */
export interface SummaryResult extends NoteDraft {
  mindMap?: MindMapDraft;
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
