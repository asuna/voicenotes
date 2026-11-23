import type { NoteBlock } from '@voicenotes/domain';

/**
 * A standalone HTML export: the note (and optionally the transcript) as one
 * self-contained document with no external assets, so it opens from disk,
 * survives an email attachment and prints sensibly. Everything is escaped —
 * block text is model output and must never become markup.
 */
export interface NoteHtmlInput {
  /** Session title, used only when the note has no title of its own. */
  sessionTitle: string;
  noteTitle: string | null;
  blocks: NoteBlock[];
  transcript: string | null;
  exportedAt: Date;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderBlocks(blocks: NoteBlock[]): string {
  const out: string[] = [];
  let inList = false;
  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  for (const block of blocks) {
    if (block.type === 'bullet') {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${escapeHtml(block.text)}</li>`);
      continue;
    }
    closeList();
    if (block.type === 'heading') {
      const level = Math.min(3, Math.max(1, block.level ?? 2));
      out.push(`<h${level}>${escapeHtml(block.text)}</h${level}>`);
      continue;
    }
    out.push(`<p>${escapeHtml(block.text)}</p>`);
  }
  closeList();
  return out.join('\n');
}

const STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 3rem 1.5rem 4rem;
    background: #f5f7f7;
    color: #202d2c;
    font: 16px/1.75 ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  article { max-width: 46rem; margin: 0 auto; padding: 2.5rem; background: #fff; border-radius: 12px; }
  h1 { margin: 0 0 0.4rem; font-size: 1.6rem; line-height: 1.35; }
  h2, h3 { margin: 1.8rem 0 0.6rem; font-size: 1.15rem; line-height: 1.4; }
  p, li { overflow-wrap: anywhere; }
  ul { margin: 0 0 1rem; padding-left: 1.4rem; }
  li { margin-block: 0.3rem; }
  li::marker { color: #0b756b; }
  .meta { margin: 0 0 2rem; color: #596b69; font-size: 0.85rem; }
  .transcript p { white-space: pre-wrap; margin: 0 0 0.8rem; }
  @media print {
    body { padding: 0; background: #fff; }
    article { max-width: none; padding: 0; border-radius: 0; }
  }
`.trim();

export function renderNoteHtml(input: NoteHtmlInput): string {
  const title = input.noteTitle ?? input.sessionTitle;
  const parts: string[] = [];
  if (input.noteTitle) parts.push(`<h1>${escapeHtml(input.noteTitle)}</h1>`);
  parts.push(renderBlocks(input.blocks));
  if (input.transcript) {
    parts.push('<h2>Transcript</h2>');
    parts.push(
      `<div class="transcript">${input.transcript
        .split('\n\n')
        .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
        .join('\n')}</div>`,
    );
  }
  const exported = input.exportedAt.toISOString().slice(0, 10);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<article>
${parts.join('\n')}
<p class="meta">${escapeHtml(input.sessionTitle)} · ${exported}</p>
</article>
</body>
</html>
`;
}
