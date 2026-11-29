'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { VersionHistory } from '@/components/VersionHistory';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { resolveImageSummaryBlocks } from '@voicenotes/domain/poster';
import type { ImageSummaryBlocks, PosterPoint } from '@voicenotes/domain/poster';
import type {
  ImageSummaryLayout,
  ImageSummaryPalette,
  ImageSummarySection,
  ImageSummaryStat,
} from '@voicenotes/domain';

/**
 * Shareable summary-card image (图片总结), the poster sibling of the mind map:
 * the same summary call that writes the note also returns terse poster content —
 * a headline (the topic), the chapter outline with its one-line points, the
 * golden lines quoted from the transcript and the follow-ups — which this
 * component renders as an SVG card and can download as a PNG. The summarizer
 * also picks a layout template and an accent palette per card, and the server
 * rotates both away from the previous card, so regenerating a session never
 * produces the same poster twice. Unlike the mind map there is no node graph
 * and no interaction beyond the toolbar — the card is meant to be read and
 * shared at a glance.
 */
export interface ImageSummaryPoster {
  headline: string;
  sections: ImageSummarySection[];
  quotes?: string[];
  actions?: string[];
  stats?: ImageSummaryStat[];
  layout?: ImageSummaryLayout;
  palette?: ImageSummaryPalette;
}

type ImageSummaryDict = Dictionary['imgsummary'];

/** The generate endpoint refuses with a stable `reason`; say what actually
 * happened instead of a generic failure the reader cannot act on. */
function generateFailureMessage(reason: string | undefined, messages: ImageSummaryDict): string {
  if (reason === 'stage_active') return messages.busy;
  if (reason === 'no_transcript') return messages.noTranscript;
  if (reason === 'no_poster') return messages.noPoster;
  return messages.generateFailed;
}

const CARD_W = 720;
const PAD = 44;
const INNER = CARD_W - PAD * 2;

/**
 * Editorial poster tokens. The card is a shareable print, so it keeps the same
 * warm paper regardless of the app theme; the four accent palettes give each
 * regeneration its own colourway (ink accent + footer band).
 */
const PAPER = '#f4eee0';
const PAPER_HI = '#faf5e9';
const INK = '#1c1a16';
const MUTED = '#6b6255';
const HAIRLINE = 'rgba(28, 26, 22, 0.22)';

/** Serif for display copy, mono for slugs and labels, sans for supporting text.
 * Chinese serifs (Songti / Noto Serif CJK) are what make the magazine look. */
const SERIF =
  "'Songti SC', 'STSong', 'Noto Serif CJK SC', 'Source Han Serif SC', 'Noto Serif', 'Times New Roman', serif";
const MONO = "'SFMono-Regular', ui-monospace, 'JetBrains Mono', 'Courier New', monospace";
const SANS =
  "ui-sans-serif, system-ui, -apple-system, 'PingFang SC', 'Noto Sans CJK SC', sans-serif";

/** Same deterministic CJK/latin width model as the mind map: no DOM measuring,
 * so SSR and the client lay the card out identically. */
const charWidth = (ch: string): number => (ch.charCodeAt(0) > 0x2e80 ? 12.4 : 7);

function wrapText(text: string, budgetPx: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  let used = 0;
  let truncated = false;
  for (const ch of text) {
    const w = charWidth(ch);
    if (used + w > budgetPx && line !== '') {
      lines.push(line.replace(/\s+$/, ''));
      line = '';
      used = 0;
      if (lines.length === maxLines) {
        truncated = true;
        break;
      }
    }
    line += ch;
    used += w;
  }
  if (!truncated) {
    if (line !== '' || lines.length === 0) lines.push(line);
  } else {
    const last = lines[maxLines - 1]!;
    let trimmed = last.replace(/\s+$/, '');
    while (
      trimmed.length > 1 &&
      trimmed.split('').reduce((sum, c) => sum + charWidth(c), 0) > budgetPx - 12
    ) {
      trimmed = trimmed.slice(0, -1);
    }
    lines[maxLines - 1] = `${trimmed}…`;
  }
  return lines;
}

/** Accent colours per card. `accent` marks numbers and labels, `band` fills the
 * full-bleed footer that carries the follow-ups. */
interface Palette {
  accent: string;
  band: string;
  bandInk: string;
}

const PALETTES: Record<ImageSummaryPalette, Palette> = {
  indigo: { accent: '#2b4a7d', band: '#161b26', bandInk: '#f4eee0' },
  teal: { accent: '#1e6b57', band: '#15211c', bandInk: '#f4eee0' },
  amber: { accent: '#a3541c', band: '#221a13', bandInk: '#f4eee0' },
  rose: { accent: '#b0362c', band: '#201614', bandInk: '#f4eee0' },
};

const FALLBACK_LAYOUT: ImageSummaryLayout = 'stack';
const FALLBACK_PALETTE: ImageSummaryPalette = 'indigo';

interface RenderedPoster {
  height: number;
  elements: ReactNode[];
}

/** One laid-out chunk: its elements plus the vertical space it consumed. */
interface Block {
  elements: ReactNode[];
  height: number;
}

/** Block builders take the top edge they start at, so a column can stack them
 * without the caller threading `y` through closures. */
type BlockBuilder = (y: number) => Block;

interface BoxOptions {
  x: number;
  width: number;
  accent: string;
}

/** Vertical gap between two blocks of the same card. */
const BLOCK_GAP = 22;

function measureText(text: string, size: number): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch) * (size / 14);
  return width;
}

/** Wrap text laid out at `size` px: `charWidth` models 14px text, so the budget
 * is rescaled instead of the glyph model. */
function wrapAt(text: string, budgetPx: number, size: number, maxLines: number): string[] {
  return wrapText(text, budgetPx * (14 / size), maxLines);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function metaLabel(dateLabel: string, durationLabel: string): string {
  return [dateLabel, durationLabel].filter(Boolean).join(' · ');
}

/** Runs builders top-down from `startY` and returns their combined height. */
function flowBlocks(
  startY: number,
  gap: number,
  builders: BlockBuilder[],
): { elements: ReactNode[]; bottom: number } {
  const elements: ReactNode[] = [];
  let y = startY;
  for (const [index, build] of builders.entries()) {
    const block = build(y);
    elements.push(...block.elements);
    y += block.height + (index < builders.length - 1 ? gap : 0);
  }
  return { elements, bottom: y };
}

/** The masthead slug: brand on the left, the issue date on the right. */
function slugBlock(brand: string, right: string): BlockBuilder {
  return (y) => ({
    elements: [
      <text key="slug-left" x={PAD} y={y + 8} fontFamily={MONO} fontSize={8.5} letterSpacing={1.3} fill={INK}>
        {brand.toUpperCase()}
      </text>,
      <text
        key="slug-right"
        x={CARD_W - PAD}
        y={y + 8}
        textAnchor="end"
        fontFamily={MONO}
        fontSize={8.5}
        letterSpacing={1.3}
        fill={MUTED}
      >
        {right.toUpperCase()}
      </text>,
    ],
    height: 10,
  });
}

/** Full-bleed double rule: the magazine's masthead divider. */
function doubleRuleBlock(): BlockBuilder {
  return (y) => ({
    elements: [
      <line key="rule-a" x1={0} y1={y} x2={CARD_W} y2={y} stroke={INK} strokeOpacity={0.7} strokeWidth={1} />,
      <line key="rule-b" x1={0} y1={y + 3} x2={CARD_W} y2={y + 3} stroke={INK} strokeOpacity={0.3} strokeWidth={1} />,
    ],
    height: 4,
  });
}

/** Mono text width: a monospace glyph is ~0.62em, plus the tracking. */
function measureMono(text: string, size: number): number {
  return text.length * (size * 0.62 + 0.9);
}

/** Small mono label chip, the magazine's section marker. */
function chipBlock(
  label: string,
  options: { x: number; fill: string; ink: string },
): BlockBuilder {
  const text = label.toUpperCase();
  const size = 8.5;
  const width = measureMono(text, size) + 14;
  return (y) => {
    // Several chips share one parent array, so the keys carry the position.
    const key = `chip-${text}-${options.x}-${Math.round(y)}`;
    return {
      elements: [
        <rect key={`${key}-bg`} x={options.x} y={y} width={width} height={size + 8} fill={options.fill} />,
        <text
          key={`${key}-label`}
          x={options.x + 7}
          y={y + size + 1}
          fontFamily={MONO}
          fontSize={size}
          letterSpacing={0.9}
          fill={options.ink}
        >
          {text}
        </text>,
      ],
      height: size + 8,
    };
  };
}

/** Serif display line: the topic, a chapter name, a golden line. */
function serifBlock(
  text: string,
  options: { x: number; width: number; size: number; maxLines: number; fill?: string; italic?: boolean; weight?: number },
): BlockBuilder {
  return (y) => {
    const lines = wrapAt(text, options.width, options.size, options.maxLines);
    const lineHeight = Math.round(options.size * 1.28);
    return {
      elements: lines.map((line, index) => (
        <text
          key={`serif-${index}`}
          x={options.x}
          y={y + options.size + index * lineHeight}
          fontFamily={SERIF}
          fontSize={options.size}
          fontWeight={options.weight ?? 600}
          fontStyle={options.italic ? 'italic' : 'normal'}
          fill={options.fill ?? INK}
        >
          {line}
        </text>
      )),
      height: lines.length * lineHeight,
    };
  };
}

/** Sans supporting line, muted and small. */
function subLineBlock(text: string, options: { x: number; width: number; fill?: string }): BlockBuilder {
  return (y) => {
    const lines = wrapAt(text, options.width, 10.5, 2);
    return {
      elements: lines.map((line, index) => (
        <text
          key={`sub-${index}`}
          x={options.x}
          y={y + 9 + index * 15}
          fontFamily={SANS}
          fontSize={10.5}
          letterSpacing={0.6}
          fill={options.fill ?? MUTED}
        >
          {line}
        </text>
      )),
      height: lines.length * 15,
    };
  };
}

/** Colourway spec: the figures the transcript states, as print-like tiles. */
function statTilesBlock(stats: ImageSummaryStat[], options: BoxOptions): BlockBuilder {
  return (y) => {
    const gap = 12;
    // Figures stay tile-sized; a single stat should not stretch across the page.
    const tileWidth = Math.min(168, (options.width - gap * (stats.length - 1)) / stats.length);
    const height = 58;
    const elements: ReactNode[] = [];
    for (const [index, stat] of stats.entries()) {
      const x = options.x + index * (tileWidth + gap);
      elements.push(
        <rect
          key={`stat-${index}-box`}
          x={x}
          y={y}
          width={tileWidth}
          height={height}
          fill="none"
          stroke={HAIRLINE}
          strokeWidth={1}
        />,
        <text
          key={`stat-${index}-value`}
          x={x + 12}
          y={y + 30}
          fontFamily={SERIF}
          fontSize={26}
          fontWeight={700}
          fill={options.accent}
        >
          {stat.value}
        </text>,
        <text
          key={`stat-${index}-label`}
          x={x + 12}
          y={y + 46}
          fontFamily={MONO}
          fontSize={8.5}
          letterSpacing={0.8}
          fill={MUTED}
        >
          {stat.label.toUpperCase()}
        </text>,
      );
    }
    return { elements, height };
  };
}

/** The outline as a numbered table of contents. */
function contentsBlock(chapters: string[], options: BoxOptions & { columns: number }): BlockBuilder {
  return (y) => {
    const columnGap = 22;
    const columnWidth = (options.width - columnGap * (options.columns - 1)) / options.columns;
    const rowHeight = 30;
    const elements: ReactNode[] = [];
    const rows = Math.ceil(chapters.length / options.columns);
    for (const [index, chapter] of chapters.entries()) {
      const column = Math.floor(index / rows);
      const row = index % rows;
      const x = options.x + column * (columnWidth + columnGap);
      const rowY = y + row * rowHeight;
      const lines = wrapAt(chapter, columnWidth - 30, 15, 1);
      elements.push(
        <text
          key={`toc-${index}-number`}
          x={x}
          y={rowY + 12}
          fontFamily={MONO}
          fontSize={9}
          letterSpacing={0.9}
          fill={options.accent}
        >
          {pad2(index + 1)}
        </text>,
        <text
          key={`toc-${index}-name`}
          x={x + 26}
          y={rowY + 13}
          fontFamily={SERIF}
          fontSize={15}
          fontWeight={600}
          fill={INK}
        >
          {lines[0] ?? chapter}
        </text>,
        <line
          key={`toc-${index}-rule`}
          x1={x}
          y1={rowY + rowHeight - 8}
          x2={x + columnWidth}
          y2={rowY + rowHeight - 8}
          stroke={HAIRLINE}
          strokeWidth={1}
        />,
      );
    }
    return { elements, height: rows * rowHeight };
  };
}

/** The points as a numbered index with a supporting second line each. */
function indexBlock(points: PosterPoint[], options: BoxOptions & { size?: number; detailSize?: number }): BlockBuilder {
  return (y) => {
    const size = options.size ?? 15.5;
    const detailSize = options.detailSize ?? 10.5;
    const lineHeight = Math.round(size * 1.35);
    const detailLineHeight = 14;
    const indent = 28;
    const elements: ReactNode[] = [];
    let cursor = y;

    for (const [index, point] of points.entries()) {
      if (index > 0) {
        elements.push(
          <line
            key={`index-${index}-rule`}
            x1={options.x}
            y1={cursor}
            x2={options.x + options.width}
            y2={cursor}
            stroke={HAIRLINE}
            strokeWidth={1}
          />,
        );
        cursor += 9;
      }
      const lines = wrapAt(point.text, options.width - indent, size, 2);
      elements.push(
        <text
          key={`index-${index}-number`}
          x={options.x}
          y={cursor + size - 3}
          fontFamily={MONO}
          fontSize={9}
          letterSpacing={0.9}
          fill={options.accent}
        >
          {pad2(index + 1)}
        </text>,
      );
      for (const [lineIndex, line] of lines.entries()) {
        elements.push(
          <text
            key={`index-${index}-text-${lineIndex}`}
            x={options.x + indent}
            y={cursor + size - 2 + lineIndex * lineHeight}
            fontFamily={SERIF}
            fontSize={size}
            fontWeight={600}
            fill={INK}
          >
            {line}
          </text>,
        );
      }
      cursor += lines.length * lineHeight;

      if (point.detail) {
        const detailLines = wrapAt(point.detail, options.width - indent, detailSize, 2);
        for (const [lineIndex, line] of detailLines.entries()) {
          elements.push(
            <text
              key={`index-${index}-detail-${lineIndex}`}
              x={options.x + indent}
              y={cursor + detailSize + lineIndex * detailLineHeight}
              fontFamily={SANS}
              fontSize={detailSize}
              fill={MUTED}
            >
              {line}
            </text>,
          );
        }
        cursor += detailLines.length * detailLineHeight + 2;
      }
      cursor += 12;
    }

    return { elements, height: cursor - y };
  };
}

/** Golden lines in a bordered pull-quote box. */
function quoteBoxBlock(quotes: string[], options: BoxOptions): BlockBuilder {
  return (y) => {
    const pad = 18;
    const innerWidth = options.width - pad * 2;
    const size = 19;
    const lineHeight = 27;
    const quoteBlocks = quotes.map((quote) => wrapAt(`“${quote}”`, innerWidth, size, 2));
    const quotesHeight = quoteBlocks.reduce((sum, lines) => sum + lines.length * lineHeight, 0);
    const gap = quotes.length > 1 ? 14 : 0;
    const height = pad + 18 + 12 + quotesHeight + gap + pad - 6;
    const elements: ReactNode[] = [
      <rect
        key="quote-box"
        x={options.x}
        y={y}
        width={options.width}
        height={height}
        fill={PAPER_HI}
        stroke={HAIRLINE}
        strokeWidth={1}
      />,
    ];
    let cursor = y + pad;
    elements.push(
      ...chipBlock('金句 / PULL QUOTE', { x: options.x + pad, fill: options.accent, ink: PAPER })(cursor).elements,
    );
    cursor += 18 + 10;
    for (const [index, lines] of quoteBlocks.entries()) {
      if (index > 0) cursor += gap;
      for (const [lineIndex, line] of lines.entries()) {
        elements.push(
          <text
            key={`quote-${index}-${lineIndex}`}
            x={options.x + pad}
            y={cursor + size - 4 + lineIndex * lineHeight}
            fontFamily={SERIF}
            fontSize={size}
            fontStyle="italic"
            fill={INK}
          >
            {line}
          </text>,
        );
      }
      cursor += lines.length * lineHeight;
    }
    return { elements, height };
  };
}

/** The follow-ups as a full-bleed dark band, twice as wide as the page text. */
function actionsBandBlock(actions: string[], palette: Palette): BlockBuilder {
  return (y) => {
    const columns = actions.length > 1 ? 2 : 1;
    const columnGap = 24;
    const columnWidth = (INNER - columnGap * (columns - 1)) / columns;
    const size = 12.5;
    const lineHeight = 17;
    const rows: Array<{ index: number; lines: string[] }> = actions.map((action, index) => ({
      index,
      lines: wrapAt(action, columnWidth - 18, size, 2),
    }));
    const rowCount = Math.ceil(rows.length / columns);
    const rowHeights: number[] = [];
    for (let row = 0; row < rowCount; row += 1) {
      const cells = rows.slice(row * columns, row * columns + columns);
      rowHeights[row] = Math.max(...cells.map((cell) => cell.lines.length * lineHeight + 8));
    }
    const top = 22;
    const labelHeight = 20;
    const bodyHeight = rowHeights.reduce((sum, value) => sum + value, 0);
    const height = top + labelHeight + bodyHeight + 24;

    const elements: ReactNode[] = [
      <rect key="band" x={0} y={y} width={CARD_W} height={height} fill={palette.band} />,
      <rect key="band-mark" x={PAD} y={y + top} width={26} height={3} fill={palette.accent} />,
      <text
        key="band-label"
        x={PAD + 34}
        y={y + top + 4}
        fontFamily={MONO}
        fontSize={8.5}
        letterSpacing={1.2}
        fill={palette.bandInk}
        fillOpacity={0.72}
      >
        {'ACTION ITEMS / 行动项'}
      </text>,
    ];

    let cursor = y + top + labelHeight;
    for (const [row, rowHeight] of rowHeights.entries()) {
      for (let column = 0; column < columns; column += 1) {
        const cell = rows[row * columns + column];
        if (!cell) continue;
        const x = PAD + column * (columnWidth + columnGap);
        elements.push(
          <rect
            key={`action-${cell.index}-box`}
            x={x}
            y={cursor + 1}
            width={9}
            height={9}
            rx={1.5}
            fill="none"
            stroke={palette.accent}
            strokeWidth={1.4}
          />,
        );
        for (const [lineIndex, line] of cell.lines.entries()) {
          elements.push(
            <text
              key={`action-${cell.index}-${lineIndex}`}
              x={x + 18}
              y={cursor + size - 2 + lineIndex * lineHeight}
              fontFamily={SANS}
              fontSize={size}
              fill={palette.bandInk}
            >
              {line}
            </text>,
          );
        }
      }
      cursor += rowHeight;
    }

    return { elements, height };
  };
}

/** Page footer: source line on the left, the reading time on the right. */
function footerBlock(dateLabel: string, durationLabel: string, brand: string): BlockBuilder {
  return (y) => ({
    elements: [
      <text key="footer-left" x={PAD} y={y + 8} fontFamily={MONO} fontSize={8} letterSpacing={0.8} fill={MUTED}>
        {`${brand.toUpperCase()} · ${dateLabel}`}
      </text>,
      <text
        key="footer-right"
        x={CARD_W - PAD}
        y={y + 8}
        textAnchor="end"
        fontFamily={MONO}
        fontSize={8}
        letterSpacing={0.8}
        fill={MUTED}
      >
        {durationLabel.toUpperCase()}
      </text>,
    ],
    height: 10,
  });
}

interface PosterContext {
  poster: ImageSummaryPoster;
  palette: Palette;
  blocks: ImageSummaryBlocks;
  brand: string;
  dateLabel: string;
  durationLabel: string;
}

/** The masthead used by every layout: slug, double rule, serif topic, sub line. */
function mastheadBuilders(
  context: PosterContext,
  options: { size: number; sub: string },
): BlockBuilder[] {
  return [
    slugBlock(context.brand, context.dateLabel),
    doubleRuleBlock(),
    serifBlock(context.poster.headline, {
      x: PAD,
      width: INNER,
      size: options.size,
      maxLines: 2,
      weight: 700,
    }),
    subLineBlock(options.sub, { x: PAD, width: INNER }),
  ];
}

function summaryLine(blocks: ImageSummaryBlocks, durationLabel: string): string {
  const parts = [`${blocks.outline.length} 章节`, `${blocks.points.length} 要点`];
  if (blocks.actions.length > 0) parts.push(`${blocks.actions.length} 行动项`);
  return [durationLabel, parts.join(' / ')].filter(Boolean).join(' · ');
}

/** stack: one column — masthead, pull quote, contents, points, band. */
function renderStack(context: PosterContext): RenderedPoster {
  const { poster, palette, blocks } = context;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const builders: BlockBuilder[] = [
    ...mastheadBuilders(context, {
      size: 40,
      sub: summaryLine(blocks, context.durationLabel),
    }),
  ];
  if (stats.length > 0) {
    builders.push(statTilesBlock(stats, { x: PAD, width: INNER, accent: palette.accent }));
  }
  if (blocks.quotes.length > 0) {
    builders.push(quoteBoxBlock(blocks.quotes, { x: PAD, width: INNER, accent: palette.accent }));
  }
  if (blocks.outline.length > 0) {
    builders.push(
      chipBlock('目录 / CONTENTS', { x: PAD, fill: palette.accent, ink: PAPER }),
      contentsBlock(blocks.outline, { x: PAD, width: INNER, accent: palette.accent, columns: 2 }),
    );
  }
  if (blocks.points.length > 0) {
    builders.push(
      chipBlock('要点 / POINTS', { x: PAD, fill: palette.accent, ink: PAPER }),
      indexBlock(blocks.points, { x: PAD, width: INNER, accent: palette.accent }),
    );
  }

  const flow = flowBlocks(PAD + 22, BLOCK_GAP, builders);
  const elements = [...flow.elements];
  let bottom = flow.bottom;

  if (blocks.actions.length > 0) {
    const band = actionsBandBlock(blocks.actions, palette)(bottom + 30);
    elements.push(...band.elements);
    bottom += 30 + band.height;
  }
  const footer = footerBlock(context.dateLabel, context.durationLabel, context.brand)(bottom + 24);
  elements.push(...footer.elements);

  return { height: bottom + 24 + footer.height + 22, elements };
}

/** split: contents and figures in a narrow left rail, points on the right. */
function renderSplit(context: PosterContext): RenderedPoster {
  const { poster, palette, blocks } = context;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const railWidth = 204;
  const columnGap = 26;
  const rightWidth = INNER - railWidth - columnGap;

  const masthead = flowBlocks(
    PAD + 22,
    BLOCK_GAP,
    mastheadBuilders(context, {
      size: 34,
      sub: summaryLine(blocks, context.durationLabel),
    }),
  );
  const elements = [...masthead.elements];
  let bottom = masthead.bottom + 8;

  const railTop = bottom;
  const railBuilders: BlockBuilder[] = [];
  if (stats.length > 0) {
    railBuilders.push(
      statTilesBlock(stats, { x: PAD, width: railWidth, accent: palette.accent }),
    );
  }
  if (blocks.outline.length > 0) {
    railBuilders.push(
      chipBlock('目录 / CONTENTS', { x: PAD, fill: palette.accent, ink: PAPER }),
      contentsBlock(blocks.outline, {
        x: PAD,
        width: railWidth,
        accent: palette.accent,
        columns: 1,
      }),
    );
  }
  const rail = flowBlocks(railTop, 18, railBuilders);
  elements.push(...rail.elements);

  const rightTop = bottom;
  const rightBuilders: BlockBuilder[] = [];
  if (blocks.quotes.length > 0) {
    rightBuilders.push(
      quoteBoxBlock(blocks.quotes, {
        x: PAD + railWidth + columnGap,
        width: rightWidth,
        accent: palette.accent,
      }),
    );
  }
  if (blocks.points.length > 0) {
    rightBuilders.push(
      chipBlock('要点 / POINTS', {
        x: PAD + railWidth + columnGap,
        fill: palette.accent,
        ink: PAPER,
      }),
      indexBlock(blocks.points, {
        x: PAD + railWidth + columnGap,
        width: rightWidth,
        accent: palette.accent,
        size: 14,
      }),
    );
  }
  const right = flowBlocks(rightTop, 18, rightBuilders);
  elements.push(...right.elements);

  bottom = Math.max(rail.bottom, right.bottom);

  if (blocks.actions.length > 0) {
    const band = actionsBandBlock(blocks.actions, palette)(bottom + 30);
    elements.push(...band.elements);
    bottom += 30 + band.height;
  }
  const footer = footerBlock(context.dateLabel, context.durationLabel, context.brand)(bottom + 24);
  elements.push(...footer.elements);

  return { height: bottom + 24 + footer.height + 22, elements };
}

/** timeline: the chapters run as a numbered strip across the page. */
function chapterStripBlock(chapters: string[], options: BoxOptions): BlockBuilder {
  return (y) => {
    const size = 13;
    const rowHeight = 24;
    const gap = 20;
    const elements: ReactNode[] = [];
    let cursorX = options.x;
    let cursorY = y;
    for (const [index, chapter] of chapters.entries()) {
      const numberWidth = measureText(pad2(index + 1), 8.5) + 8;
      const nameWidth = measureText(chapter, size);
      const cellWidth = numberWidth + nameWidth;
      if (cursorX > options.x && cursorX + cellWidth > options.x + options.width) {
        cursorX = options.x;
        cursorY += rowHeight;
      }
      elements.push(
        <text
          key={`strip-${index}-number`}
          x={cursorX}
          y={cursorY + size - 1}
          fontFamily={MONO}
          fontSize={8.5}
          letterSpacing={0.9}
          fill={options.accent}
        >
          {pad2(index + 1)}
        </text>,
        <text
          key={`strip-${index}-name`}
          x={cursorX + numberWidth}
          y={cursorY + size}
          fontFamily={SERIF}
          fontSize={size}
          fontWeight={600}
          fill={INK}
        >
          {chapter}
        </text>,

      );
      cursorX += cellWidth + gap;
    }
    return { elements, height: cursorY - y + size + 4 };
  };
}

function renderTimeline(context: PosterContext): RenderedPoster {
  const { poster, palette, blocks } = context;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const builders: BlockBuilder[] = [
    ...mastheadBuilders(context, {
      size: 36,
      sub: summaryLine(blocks, context.durationLabel),
    }),
  ];
  if (blocks.outline.length > 0) {
    builders.push(
      chipBlock('章节 / CHAPTERS', { x: PAD, fill: palette.accent, ink: PAPER }),
      chapterStripBlock(blocks.outline, { x: PAD, width: INNER, accent: palette.accent }),
    );
  }
  if (blocks.points.length > 0) {
    builders.push(
      chipBlock('要点 / POINTS', { x: PAD, fill: palette.accent, ink: PAPER }),
      indexBlock(blocks.points, { x: PAD, width: INNER, accent: palette.accent }),
    );
  }
  if (blocks.quotes.length > 0) {
    builders.push(quoteBoxBlock(blocks.quotes, { x: PAD, width: INNER, accent: palette.accent }));
  }
  if (stats.length > 0) {
    builders.push(statTilesBlock(stats, { x: PAD, width: INNER, accent: palette.accent }));
  }

  const flow = flowBlocks(PAD + 22, BLOCK_GAP, builders);
  const elements = [...flow.elements];
  let bottom = flow.bottom;

  if (blocks.actions.length > 0) {
    const band = actionsBandBlock(blocks.actions, palette)(bottom + 30);
    elements.push(...band.elements);
    bottom += 30 + band.height;
  }
  const footer = footerBlock(context.dateLabel, context.durationLabel, context.brand)(bottom + 24);
  elements.push(...footer.elements);

  return { height: bottom + 24 + footer.height + 22, elements };
}

/** spotlight: an inverted masthead band, a big pull quote, then two columns. */
function renderSpotlight(context: PosterContext): RenderedPoster {
  const { poster, palette, blocks } = context;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const headlineLines = wrapAt(context.poster.headline, INNER, 40, 2);
  const headlineHeight = headlineLines.length * 52;
  const bandHeight = 30 + 12 + 22 + headlineHeight + 10 + 16 + 26;

  const elements: ReactNode[] = [
    <rect key="masthead-band" x={0} y={0} width={CARD_W} height={bandHeight} fill={palette.band} />,
    <text
      key="masthead-slug-left"
      x={PAD}
      y={30}
      fontFamily={MONO}
      fontSize={8.5}
      letterSpacing={1.3}
      fill={palette.bandInk}
      fillOpacity={0.7}
    >
      {context.brand.toUpperCase()}
    </text>,
    <text
      key="masthead-slug-right"
      x={CARD_W - PAD}
      y={30}
      textAnchor="end"
      fontFamily={MONO}
      fontSize={8.5}
      letterSpacing={1.3}
      fill={palette.bandInk}
      fillOpacity={0.7}
    >
      {context.dateLabel.toUpperCase()}
    </text>,
    <line
      key="masthead-rule"
      x1={PAD}
      y1={40}
      x2={CARD_W - PAD}
      y2={40}
      stroke={palette.bandInk}
      strokeOpacity={0.35}
      strokeWidth={1}
    />,
  ];
  for (const [index, line] of headlineLines.entries()) {
    elements.push(
      <text
        key={`masthead-headline-${index}`}
        x={PAD}
        y={74 + index * 52}
        fontFamily={SERIF}
        fontSize={40}
        fontWeight={700}
        fill={palette.bandInk}
      >
        {line}
      </text>,
    );
  }
  const subTop = 74 + headlineHeight;
  elements.push(
    <rect key="masthead-mark" x={PAD} y={subTop + 6} width={26} height={2} fill={palette.accent} />,
    <text
      key="masthead-sub"
      x={PAD + 34}
      y={subTop + 11}
      fontFamily={MONO}
      fontSize={8.5}
      letterSpacing={1}
      fill={palette.bandInk}
      fillOpacity={0.78}
    >
      {summaryLine(blocks, context.durationLabel).toUpperCase()}
    </text>,
  );

  const bodyY = bandHeight + 26;
  const columnGap = 24;
  const columnWidth = (INNER - columnGap) / 2;
  let bottom = bodyY;

  const builders: BlockBuilder[] = [];
  if (blocks.quotes.length > 0) {
    builders.push(quoteBoxBlock(blocks.quotes, { x: PAD, width: INNER, accent: palette.accent }));
  }
  const flow = flowBlocks(bodyY, BLOCK_GAP, builders);
  elements.push(...flow.elements);
  bottom = flow.bottom;

  const railTop = bottom + (blocks.quotes.length > 0 ? 26 : 0);
  const railBuilders: BlockBuilder[] = [];
  if (blocks.outline.length > 0) {
    railBuilders.push(
      chipBlock('目录 / CONTENTS', { x: PAD, fill: palette.accent, ink: PAPER }),
      contentsBlock(blocks.outline, {
        x: PAD,
        width: columnWidth,
        accent: palette.accent,
        columns: 1,
      }),
    );
  }
  if (stats.length > 0) {
    railBuilders.push(
      statTilesBlock(stats, { x: PAD, width: columnWidth, accent: palette.accent }),
    );
  }
  const rail = flowBlocks(railTop, 18, railBuilders);
  elements.push(...rail.elements);

  const columnBuilders: BlockBuilder[] = [];
  if (blocks.points.length > 0) {
    columnBuilders.push(
      chipBlock('要点 / POINTS', {
        x: PAD + columnWidth + columnGap,
        fill: palette.accent,
        ink: PAPER,
      }),
      indexBlock(blocks.points, {
        x: PAD + columnWidth + columnGap,
        width: columnWidth,
        accent: palette.accent,
        size: 13.5,
        detailSize: 10,
      }),
    );
  }
  const column = flowBlocks(railTop, 18, columnBuilders);
  elements.push(...column.elements);

  bottom = Math.max(rail.bottom, column.bottom, bottom);

  if (blocks.actions.length > 0) {
    const band = actionsBandBlock(blocks.actions, palette)(bottom + 30);
    elements.push(...band.elements);
    bottom += 30 + band.height;
  }
  const footer = footerBlock(context.dateLabel, context.durationLabel, context.brand)(bottom + 24);
  elements.push(...footer.elements);

  return { height: bottom + 24 + footer.height + 22, elements };
}

/** Pure layout pass: turns the poster content into positioned SVG elements.
 * The template and palette come from the stored row (the summarizer picks them
 * and the server rotates them per generation); rows written before the
 * templates existed fall back to the stacked card in indigo. */
function renderPoster(
  poster: ImageSummaryPoster,
  brand: string,
  dateLabel: string,
  durationLabel: string,
): RenderedPoster {
  const context: PosterContext = {
    poster,
    palette: PALETTES[poster.palette ?? FALLBACK_PALETTE] ?? PALETTES[FALLBACK_PALETTE],
    blocks: resolveImageSummaryBlocks(poster),
    brand,
    dateLabel,
    durationLabel,
  };
  switch (poster.layout ?? FALLBACK_LAYOUT) {
    case 'split':
      return renderSplit(context);
    case 'timeline':
      return renderTimeline(context);
    case 'spotlight':
      return renderSpotlight(context);
    default:
      return renderStack(context);
  }
}
export function ImageSummaryCard({
  dict,
  versions,
  sessionId,
  sessionTitle,
  brand,
  poster,
  stale,
  dateLabel,
  durationLabel,
}: {
  dict: ImageSummaryDict;
  versions: Dictionary['versions'];
  sessionId: string;
  sessionTitle: string;
  brand: string;
  poster: ImageSummaryPoster | null;
  stale: boolean;
  dateLabel: string;
  durationLabel: string;
}) {
  const router = useRouter();
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [exportFailed, setExportFailed] = useState(false);

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/image-summary/generate`, { method: 'POST' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { details?: { reason?: string } };
        } | null;
        setGenerateError(generateFailureMessage(payload?.error?.details?.reason, dict));
        return;
      }
      router.refresh();
    } catch {
      setGenerateError(dict.generateFailed);
    } finally {
      setGenerating(false);
    }
  }

  const triggerButton = (testid: string) => (
    <button
      type="button"
      className="ds-btn ds-btn-ghost ds-btn-sm"
      disabled={generating}
      onClick={() => void generate()}
      data-testid={testid}
    >
      <Icon name="sparkles" size={13} />
      <span>{generating ? dict.generating : poster ? dict.regenerate : dict.generate}</span>
    </button>
  );

  /** PNG export: same pipeline as the mind map — serialize the inline SVG with
   * every CSS variable resolved to a concrete colour (a standalone image
   * cannot read the theme), rasterize at 2x, download. */
  async function exportPng() {
    const svgEl = document.querySelector('[data-testid="imgsummary-poster"] svg');
    if (!svgEl || !poster) return;
    try {
      const computed = getComputedStyle(document.documentElement);
      const varValue = (name: string, fallback?: string): string =>
        computed.getPropertyValue(name).trim() || fallback?.trim() || '#cccccc';
      const resolveVars = (text: string): string =>
        text.replace(
          /var\((--[A-Za-z0-9-]+)(?:\s*,\s*([^)]*))?\)/g,
          (_match, name: string, fallback?: string) => varValue(name, fallback),
        );
      const height = Number(svgEl.getAttribute('height') ?? 0);
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(CARD_W));
      clone.setAttribute('height', String(height));
      clone.setAttribute(
        'font-family',
        'ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
      );
      // The card is paper, not app surface: the exported PNG keeps the stock.
      const bg = PAPER;
      let markup = resolveVars(new XMLSerializer().serializeToString(clone));
      const openEnd = markup.indexOf('>');
      markup = `${markup.slice(0, openEnd)}><rect x="0" y="0" width="${CARD_W}" height="${height}" fill="${bg}" />${markup.slice(openEnd + 1)}`;

      const svgBlob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('svg render failed'));
        image.src = url;
      });
      const scale = 2;
      const raster = document.createElement('canvas');
      raster.width = CARD_W * scale;
      raster.height = height * scale;
      const ctx = raster.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, raster.width, raster.height);
      ctx.drawImage(image, 0, 0, raster.width, raster.height);
      URL.revokeObjectURL(url);
      const pngBlob = await new Promise<Blob | null>((resolve) => raster.toBlob(resolve, 'image/png'));
      if (!pngBlob) throw new Error('png encode failed');
      const download = document.createElement('a');
      const slug = sessionTitle.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'session';
      download.href = URL.createObjectURL(pngBlob);
      download.download = `summary-${slug}.png`;
      download.click();
      URL.revokeObjectURL(download.href);
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  }

  if (!poster) {
    return (
      <div>
        <div className="section-heading">
          <h2 className="section-title m-0">{dict.title}</h2>
        </div>
        <p className="empty-state" data-testid="imgsummary-empty">
          {dict.empty}
        </p>
        <div className="flex items-center gap-2">
          {triggerButton('imgsummary-generate')}
          {generateError ? (
            <span className="text-xs text-[var(--danger)]" role="alert">
              {generateError}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  const { height, elements } = renderPoster(poster, brand, dateLabel, durationLabel);

  return (
    <div>
      <div className="section-heading flex-wrap">
        <h2 className="section-title m-0 flex-none whitespace-nowrap">{dict.title}</h2>
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <VersionHistory versions={versions} sessionId={sessionId} kind="imgsummary" />
          {triggerButton('imgsummary-regenerate')}
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => void exportPng()}
            data-testid="imgsummary-export-png"
          >
            <Icon name="download" size={13} />
            <span>{dict.exportPng}</span>
          </button>
        </span>
      </div>
      {stale ? (
        <p className="error-banner" data-testid="imgsummary-stale">
          {dict.stale}
        </p>
      ) : null}
      {generateError ? (
        <p className="text-xs text-[var(--danger)] mb-2" role="alert" data-testid="imgsummary-generate-failed">
          {generateError}
        </p>
      ) : null}
      {exportFailed ? (
        <p className="text-xs text-[var(--danger)] mb-2" role="alert" data-testid="imgsummary-export-failed">
          {dict.exportFailed}
        </p>
      ) : null}
      <div
        className="rounded-lg border border-[rgba(28,26,22,0.14)] p-3"
        style={{ backgroundColor: PAPER }}
        data-testid="imgsummary-poster"
        data-layout={poster.layout ?? FALLBACK_LAYOUT}
        data-palette={poster.palette ?? FALLBACK_PALETTE}
      >
        <svg
          viewBox={`0 0 ${CARD_W} ${height}`}
          width="100%"
          height={height}
          style={{ maxWidth: CARD_W, display: 'block', margin: '0 auto' }}
          role="img"
          aria-label={`${dict.title}: ${poster.headline}`}
        >
          {elements}
        </svg>
      </div>
    </div>
  );
}
