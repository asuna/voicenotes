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
export interface MindMapNode {
  label: string;
  children?: MindMapNode[];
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
