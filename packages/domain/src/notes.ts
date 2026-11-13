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

/** Recursive outline node for the auto-generated mind map. */
/** Recursive outline node for the auto-generated mind map. `tMs`, when set,
 * is the first transcript segment whose text contains the label — the anchor
 * for jumping to this point in the recording. */
export interface MindMapNode {
  label: string;
  tMs?: number;
  children?: MindMapNode[];
}

export interface MindMapTimestampSource {
  text: string;
  startMs: number;
}

/**
 * Anchors every outline node to the recording: a node links to the earliest
 * transcript segment whose normalized text contains the normalized label.
 * Purely mechanical (no LLM guesswork), so a timestamp is always a real
 * position in the recording; labels the model paraphrased simply stay
 * unlinked. Normalization strips whitespace/punctuation/symbols and
 * lowercases, so "Q4 路线图" matches "q4路线图?".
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
  const match = (label: string): number | undefined => {
    const norm = normalize(label);
    if (norm.length < 2) return undefined;
    let best: number | undefined;
    for (const segment of flat) {
      if (!segment.norm.includes(norm)) continue;
      if (best === undefined || segment.startMs < best) best = segment.startMs;
    }
    return best;
  };
  const walk = (current: MindMapNode): MindMapNode => ({
    label: current.label,
    tMs: match(current.label),
    ...(current.children ? { children: current.children.map(walk) } : {}),
  });
  return walk(node);
}

export interface MindMapDraft {
  root: MindMapNode;
}
/** SummaryProvider capability: transcript text in, structured note out. */
export interface SummarizeInput {
  transcriptText: string;
  noteLanguage: string | null;
  model: string;
  baseUrl: string;
  credential: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface SummaryAdapter {
  provider: string;
  /** The mind map, when the provider returned a usable outline, rides along. */
  summarize(input: SummarizeInput): Promise<NoteDraft & { mindMap?: MindMapDraft }>;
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
