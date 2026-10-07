import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { NoteBlock } from '@voicenotes/domain';

/**
 * Server-side PDF rendering for note exports: a real .pdf download instead of
 * the browser print path. Layout is deterministic, CJK-safe via embedded
 * Noto Sans SC subset fonts (OFL, in apps/api/assets/fonts), with
 * character-level line breaking (CJK has no spaces) and pagination.
 */

const here = dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = join(here, '../../../assets/fonts');
const FONT_REGULAR = join(FONTS_DIR, 'NotoSansSC-Regular.otf');
const FONT_BOLD = join(FONTS_DIR, 'NotoSansSC-Bold.otf');

/** Split text into unbreakable tokens: ASCII word runs, spaces, CJK chars. */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let ascii = '';
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) {
      if (ch === ' ') {
        if (ascii) {
          tokens.push(ascii);
          ascii = '';
        }
        tokens.push(' ');
      } else {
        ascii += ch;
      }
    } else {
      if (ascii) {
        tokens.push(ascii);
        ascii = '';
      }
      tokens.push(ch);
    }
  }
  if (ascii) tokens.push(ascii);
  return tokens;
}

/** Greedy width-measured line breaking (CJK chars break anywhere). */
function wrapText(doc: PDFKit.PDFDocument, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const token of tokenize(text)) {
    const candidate = line + token;
    if (line && doc.widthOfString(candidate) > maxWidth) {
      lines.push(line.trimEnd());
      line = token === ' ' ? '' : token;
    } else {
      line = candidate;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines.length > 0 ? lines : [''];
}

interface BlockStyle {
  size: number;
  bold: boolean;
  indent: number;
  spaceBefore: number;
}

function styleFor(block: NoteBlock): BlockStyle {
  if (block.type === 'heading') {
    const level = block.level ?? 2;
    return { size: level === 1 ? 16 : level === 2 ? 13.5 : 12, bold: true, indent: 0, spaceBefore: 10 };
  }
  if (block.type === 'bullet') return { size: 10.5, bold: false, indent: 14, spaceBefore: 4 };
  return { size: 10.5, bold: false, indent: 0, spaceBefore: 4 };
}

const LINE_HEIGHT = 1.6;

/**
 * Renders the CURRENT saved note (title + structured blocks) to a PDF buffer.
 */
export function renderNotePdf(title: string, blocks: NoteBlock[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 64, bottom: 64, left: 56, right: 56 },
    info: { Title: title },
  });
  doc.registerFont('sans', FONT_REGULAR);
  doc.registerFont('sans-bold', FONT_BOLD);

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });

  const left = doc.page.margins.left;
  const contentWidth = doc.page.width - left - doc.page.margins.right;
  const bottom = (): number => doc.page.height - doc.page.margins.bottom;

  const renderLines = (lines: string[], style: BlockStyle, x: number, width: number): void => {
    doc.font(style.bold ? 'sans-bold' : 'sans').fontSize(style.size);
    for (const line of lines) {
      const advance = style.size * LINE_HEIGHT;
      if (doc.y + advance > bottom()) doc.addPage();
      const y = doc.y;
      doc.text(line, x, y, { lineBreak: false });
      doc.y = y + advance;
    }
  };

  const drawBlock = (text: string, style: BlockStyle, width: number, x: number = left): void => {
    doc.font(style.bold ? 'sans-bold' : 'sans').fontSize(style.size);
    renderLines(wrapText(doc, text, width), style, x, width);
  };

  // Title as an implicit level-1 heading.
  doc.y = doc.page.margins.top;
  drawBlock(title, { size: 18, bold: true, indent: 0, spaceBefore: 0 }, contentWidth);
  doc.y += 6;

  for (const block of blocks) {
    const style = styleFor(block);
    doc.y += style.spaceBefore;
    if (block.type === 'bullet') {
      // Bullet glyph on the first line; text hangs at the indent.
      const advance = style.size * LINE_HEIGHT;
      if (doc.y + advance > bottom()) doc.addPage();
      doc.font('sans').fontSize(style.size);
      const yBefore = doc.y;
      doc.text('•', left, yBefore, { lineBreak: false });
      doc.y = yBefore;
      drawBlock(block.text, style, contentWidth - style.indent, left + style.indent);
    } else {
      drawBlock(block.text, style, contentWidth);
    }
  }

  // Page numbers (post-pass over all buffered pages).
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font('sans').fontSize(9).fillColor('#666666');
    doc.text(String(i + 1), 0, doc.page.height - doc.page.margins.bottom / 2, {
      width: doc.page.width,
      align: 'center',
      lineBreak: false,
    });
    doc.fillColor('#000000');
  }

  doc.end();
  return done;
}
