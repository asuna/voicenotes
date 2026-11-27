'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { VersionHistory } from '@/components/VersionHistory';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { resolveImageSummaryBlocks } from '@voicenotes/domain/poster';
import type { ImageSummaryBlocks } from '@voicenotes/domain/poster';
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

const CARD_W = 720;
const PAD = 48;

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

/**
 * Accent palettes. Literal colours rather than CSS variables, so the PNG export
 * needs no extra resolution, and panels are drawn as low-opacity accent fills
 * over the themed surface so both light and dark mode keep their contrast.
 */
interface Palette {
  accent: string;
  /** Text and marks drawn on a solid accent fill. */
  onAccent: string;
}

const PALETTES: Record<ImageSummaryPalette, Palette> = {
  indigo: { accent: '#4f46e5', onAccent: '#ffffff' },
  teal: { accent: '#0d9488', onAccent: '#ffffff' },
  amber: { accent: '#b45309', onAccent: '#ffffff' },
  rose: { accent: '#be123c', onAccent: '#ffffff' },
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
  y: number;
  width: number;
  accent: string;
}

/** Vertical gap between two blocks of the same card. */
const BLOCK_GAP = 26;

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

function metaLabel(dateLabel: string, durationLabel: string): string {
  return [dateLabel, durationLabel].filter(Boolean).join(' · ');
}

function brandBlock(brand: string, accent: string, fill: string): Block {
  return {
    elements: [
      <circle key="brand-dot" cx={PAD + 4} cy={PAD + 6} r={4} fill={accent} />,
      <text key="brand" x={PAD + 16} y={PAD + 11} fontSize={12} fontWeight={600} fill={fill}>
        {brand}
      </text>,
    ],
    height: 18,
  };
}

interface HeadlineOptions {
  x: number;
  y: number;
  width: number;
  size: number;
  maxLines: number;
  fill: string;
}

function headlineBlock(text: string, options: HeadlineOptions): Block {
  const lines = wrapAt(text, options.width, options.size, options.maxLines);
  const lineHeight = Math.round(options.size * 1.3);
  return {
    elements: lines.map((line, index) => (
      <text
        key={`headline-${index}`}
        x={options.x}
        y={options.y + options.size + index * lineHeight}
        fontSize={options.size}
        fontWeight={700}
        fill={options.fill}
      >
        {line}
      </text>
    )),
    height: lines.length * lineHeight,
  };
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

/** Outline: numbered chapter chips that flow across the available width. */
function outlineBlock(
  chapters: string[],
  options: BoxOptions & { onAccent: string; size?: number },
): Block {
  const size = options.size ?? 13;
  const chipHeight = size + 8;
  const rowGap = 10;
  const chipGap = 16;
  const elements: ReactNode[] = [];
  let columnX = options.x;
  let rowY = options.y;

  for (const [index, chapter] of chapters.entries()) {
    const badgeWidth = Math.max(chipHeight, 9 + String(index + 1).length * (size - 3));
    const chipWidth = badgeWidth + 8 + measureText(chapter, size);
    if (columnX > options.x && columnX + chipWidth > options.x + options.width) {
      columnX = options.x;
      rowY += chipHeight + rowGap;
    }
    const baseline = rowY + size + 1;
    elements.push(
      <rect
        key={`chapter-${index}-badge`}
        x={columnX}
        y={rowY}
        width={badgeWidth}
        height={chipHeight}
        rx={5}
        fill={options.accent}
      />,
      <text
        key={`chapter-${index}-number`}
        x={columnX + badgeWidth / 2}
        y={baseline}
        textAnchor="middle"
        fontSize={size - 2}
        fontWeight={700}
        fill={options.onAccent}
      >
        {index + 1}
      </text>,
      <text
        key={`chapter-${index}-name`}
        x={columnX + badgeWidth + 8}
        y={baseline}
        fontSize={size}
        fontWeight={600}
        fill="var(--fg)"
      >
        {chapter}
      </text>,
    );
    columnX += chipWidth + chipGap;
  }

  return { elements, height: rowY - options.y + chipHeight };
}

/** Golden lines: accent rule beside an italic verbatim quote. */
function quotesBlock(
  quotes: string[],
  options: BoxOptions & { size?: number; fill?: string },
): Block {
  const size = options.size ?? 17;
  const lineHeight = size + 7;
  const elements: ReactNode[] = [];
  let y = options.y;

  for (const [index, quote] of quotes.entries()) {
    if (index > 0) y += 14;
    const lines = wrapAt(`“${quote}”`, options.width - 18, size, 2);
    const height = lines.length * lineHeight;
    elements.push(
      <rect
        key={`quote-${index}-rule`}
        x={options.x}
        y={y + 2}
        width={3}
        height={height}
        rx={1.5}
        fill={options.accent}
      />,
    );
    for (const [lineIndex, line] of lines.entries()) {
      elements.push(
        <text
          key={`quote-${index}-${lineIndex}`}
          x={options.x + 16}
          y={y + size + lineIndex * lineHeight}
          fontSize={size}
          fontStyle="italic"
          fill={options.fill ?? 'var(--fg)'}
        >
          {line}
        </text>,
      );
    }
    y += height;
  }

  return { elements, height: y - options.y };
}

/** One-line points, bulleted. */
function pointsBlock(points: string[], options: BoxOptions & { size?: number }): Block {
  const size = options.size ?? 14;
  const lineHeight = size + 6;
  const elements: ReactNode[] = [];
  let y = options.y;

  for (const [index, point] of points.entries()) {
    const lines = wrapAt(point, options.width - 16, size, 2);
    elements.push(
      <circle key={`point-${index}-dot`} cx={options.x + 4} cy={y + size * 0.6} r={2.5} fill={options.accent} />,
    );
    for (const [lineIndex, line] of lines.entries()) {
      elements.push(
        <text
          key={`point-${index}-${lineIndex}`}
          x={options.x + 16}
          y={y + size - 1 + lineIndex * lineHeight}
          fontSize={size}
          fill="var(--fg)"
        >
          {line}
        </text>,
      );
    }
    y += lines.length * lineHeight + 4;
  }

  return { elements, height: y - options.y };
}

/** Action items: empty checkboxes the reader can tick while reading. */
function actionsBlock(
  actions: string[],
  options: BoxOptions & { size?: number },
): Block {
  const size = options.size ?? 14;
  const lineHeight = size + 6;
  const boxSize = size - 2;
  const elements: ReactNode[] = [];
  let y = options.y;

  for (const [index, action] of actions.entries()) {
    const lines = wrapAt(action, options.width - 26, size, 2);
    elements.push(
      <rect
        key={`action-${index}-box`}
        x={options.x}
        y={y + 2}
        width={boxSize}
        height={boxSize}
        rx={3.5}
        fill="none"
        stroke={options.accent}
        strokeWidth={1.6}
      />,
    );
    for (const [lineIndex, line] of lines.entries()) {
      elements.push(
        <text
          key={`action-${index}-${lineIndex}`}
          x={options.x + 26}
          y={y + size - 1 + lineIndex * lineHeight}
          fontSize={size}
          fill="var(--fg)"
        >
          {line}
        </text>,
      );
    }
    y += lines.length * lineHeight + 6;
  }

  return { elements, height: y - options.y };
}

/** Big-number tiles for the split layout's rail. */
function statsBlock(stats: ImageSummaryStat[], options: BoxOptions): Block {
  const elements: ReactNode[] = [];
  let y = options.y;

  for (const [index, stat] of stats.entries()) {
    if (index > 0) y += 14;
    elements.push(
      <text
        key={`stat-${index}-value`}
        x={options.x}
        y={y + 32}
        fontSize={34}
        fontWeight={700}
        fill={options.accent}
      >
        {stat.value}
      </text>,
      <text key={`stat-${index}-label`} x={options.x} y={y + 54} fontSize={12} fill="var(--fg-muted)">
        {stat.label}
      </text>,
    );
    y += 60;
  }

  return { elements, height: y - options.y };
}

/** Timeline: the outline as numbered nodes on a rail. */
function timelineBlock(
  chapters: string[],
  options: BoxOptions & { onAccent: string },
): Block {
  const railX = options.x + 11;
  const contentX = options.x + 34;
  const rowGap = 18;
  const nodes: Array<{ y: number; lines: string[] }> = [];
  let cursor = options.y;

  for (const chapter of chapters) {
    const nodeY = cursor + 11;
    const lines = wrapAt(chapter, options.width - 34, 15, 2);
    nodes.push({ y: nodeY, lines });
    cursor += Math.max(24, lines.length * 22) + rowGap;
  }

  const elements: ReactNode[] = [];
  const lastNode = nodes[nodes.length - 1];
  if (nodes.length > 1) {
    elements.push(
      <line
        key="rail"
        x1={railX}
        y1={nodes[0]!.y}
        x2={railX}
        y2={lastNode!.y}
        stroke={options.accent}
        strokeOpacity={0.3}
        strokeWidth={2}
      />,
    );
  }
  for (const [index, node] of nodes.entries()) {
    elements.push(
      <circle key={`node-${index}`} cx={railX} cy={node.y} r={11} fill={options.accent} />,
      <text
        key={`node-number-${index}`}
        x={railX}
        y={node.y + 4}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        fill={options.onAccent}
      >
        {index + 1}
      </text>,
    );
    for (const [lineIndex, line] of node.lines.entries()) {
      elements.push(
        <text
          key={`node-${index}-line-${lineIndex}`}
          x={contentX}
          y={node.y + 5 + lineIndex * 22}
          fontSize={15}
          fontWeight={600}
          fill="var(--fg)"
        >
          {line}
        </text>,
      );
    }
  }

  return { elements, height: cursor - rowGap - options.y };
}

interface PosterContext {
  poster: ImageSummaryPoster;
  palette: Palette;
  blocks: ImageSummaryBlocks;
  brand: string;
  dateLabel: string;
  durationLabel: string;
}

/** stack: brand, headline, meta, then every block in one column. */
function renderStack({
  poster,
  palette,
  blocks,
  brand,
  dateLabel,
  durationLabel,
}: PosterContext): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const brandRow = brandBlock(brand, palette.accent, 'var(--fg-muted)');
  const elements = [...brandRow.elements];
  let y = PAD + brandRow.height + 20;

  const headline = headlineBlock(poster.headline, {
    x: PAD,
    y,
    width: inner,
    size: 28,
    maxLines: 2,
    fill: 'var(--fg)',
  });
  elements.push(...headline.elements);
  y += headline.height + 8;

  elements.push(
    <text key="meta" x={PAD} y={y + 14} fontSize={13} fill="var(--fg-muted)">
      {metaLabel(dateLabel, durationLabel)}
    </text>,
  );
  y += 14 + 24;
  elements.push(
    <line key="divider" x1={PAD} y1={y} x2={CARD_W - PAD} y2={y} stroke="var(--border)" strokeWidth={1} />,
  );
  y += 30;

  const builders: BlockBuilder[] = [];
  if (blocks.outline.length > 0) {
    builders.push((top) =>
      outlineBlock(blocks.outline, {
        x: PAD,
        y: top,
        width: inner,
        accent: palette.accent,
        onAccent: palette.onAccent,
      }),
    );
  }
  if (blocks.quotes.length > 0) {
    builders.push((top) => quotesBlock(blocks.quotes, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }
  if (blocks.points.length > 0) {
    builders.push((top) => pointsBlock(blocks.points, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }
  if (blocks.actions.length > 0) {
    builders.push((top) => actionsBlock(blocks.actions, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }

  const flow = flowBlocks(y, BLOCK_GAP, builders);
  elements.push(...flow.elements);
  return { height: flow.bottom + PAD, elements };
}

/** split: a left rail of big-number tiles (the outline when the transcript has
 * no figures) beside the points, with the golden lines and follow-ups below. */
function renderSplit({
  poster,
  palette,
  blocks,
  brand,
  dateLabel,
  durationLabel,
}: PosterContext): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const columnGap = 28;
  const railWidth = 216;
  const rightWidth = inner - railWidth - columnGap;

  const brandRow = brandBlock(brand, palette.accent, 'var(--fg-muted)');
  const elements = [...brandRow.elements];
  elements.push(
    <text key="meta" x={CARD_W - PAD} y={PAD + 11} fontSize={13} textAnchor="end" fill="var(--fg-muted)">
      {metaLabel(dateLabel, durationLabel)}
    </text>,
  );
  let y = PAD + brandRow.height + 14 + 20;

  const headline = headlineBlock(poster.headline, {
    x: PAD,
    y,
    width: inner,
    size: 30,
    maxLines: 2,
    fill: 'var(--fg)',
  });
  elements.push(...headline.elements);
  y += headline.height + 26;

  const railTop = y;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const railUsesStats = stats.length > 0;
  const hasRail = railUsesStats || blocks.outline.length > 0;

  const railBuilders: BlockBuilder[] = [];
  if (railUsesStats) {
    railBuilders.push((top) =>
      statsBlock(stats, { x: PAD + 22, y: top, width: railWidth - 44, accent: palette.accent }),
    );
  } else if (blocks.outline.length > 0) {
    railBuilders.push((top) =>
      outlineBlock(blocks.outline, {
        x: PAD + 18,
        y: top,
        width: railWidth - 36,
        accent: palette.accent,
        onAccent: palette.onAccent,
        size: 12,
      }),
    );
  }

  let railBottom = railTop;
  if (hasRail) {
    const railFlow = flowBlocks(railTop + 20, 16, railBuilders);
    railBottom = railFlow.bottom + 20;
    elements.push(
      <rect
        key="rail-panel"
        x={PAD}
        y={railTop}
        width={railWidth}
        height={Math.max(railBottom - railTop, 56)}
        rx={14}
        fill={palette.accent}
        fillOpacity={0.09}
        stroke={palette.accent}
        strokeOpacity={0.22}
      />,
    );
    elements.push(...railFlow.elements);
  }

  const rightX = hasRail ? PAD + railWidth + columnGap : PAD;
  const rightBoxWidth = hasRail ? rightWidth : inner;
  const rightBuilders: BlockBuilder[] = [];
  if (railUsesStats && blocks.outline.length > 0) {
    rightBuilders.push((top) =>
      outlineBlock(blocks.outline, {
        x: rightX,
        y: top,
        width: rightBoxWidth,
        accent: palette.accent,
        onAccent: palette.onAccent,
      }),
    );
  }
  if (blocks.points.length > 0) {
    rightBuilders.push((top) =>
      pointsBlock(blocks.points, { x: rightX, y: top, width: rightBoxWidth, accent: palette.accent }),
    );
  }
  const rightFlow = flowBlocks(railTop, 22, rightBuilders);
  elements.push(...rightFlow.elements);

  let bottom = Math.max(railBottom, rightFlow.bottom);
  if (blocks.quotes.length > 0) {
    const quotes = quotesBlock(blocks.quotes, {
      x: PAD,
      y: bottom + 28,
      width: inner,
      accent: palette.accent,
    });
    elements.push(...quotes.elements);
    bottom += 28 + quotes.height;
  }
  if (blocks.actions.length > 0) {
    const actions = actionsBlock(blocks.actions, {
      x: PAD,
      y: bottom + 26,
      width: inner,
      accent: palette.accent,
    });
    elements.push(...actions.elements);
    bottom += 26 + actions.height;
  }

  return { height: bottom + PAD, elements };
}

/** timeline: the outline read as a sequence, then the golden lines, points and
 * follow-ups underneath. */
function renderTimeline({
  poster,
  palette,
  blocks,
  brand,
  dateLabel,
  durationLabel,
}: PosterContext): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const brandRow = brandBlock(brand, palette.accent, 'var(--fg-muted)');
  const elements = [...brandRow.elements];
  elements.push(
    <text key="meta" x={CARD_W - PAD} y={PAD + 11} fontSize={13} textAnchor="end" fill="var(--fg-muted)">
      {metaLabel(dateLabel, durationLabel)}
    </text>,
  );
  let y = PAD + brandRow.height + 14 + 20;

  const headline = headlineBlock(poster.headline, {
    x: PAD,
    y,
    width: inner,
    size: 28,
    maxLines: 2,
    fill: 'var(--fg)',
  });
  elements.push(...headline.elements);
  y += headline.height + 26;

  const builders: BlockBuilder[] = [];
  if (blocks.outline.length > 0) {
    builders.push((top) =>
      timelineBlock(blocks.outline, {
        x: PAD,
        y: top,
        width: inner,
        accent: palette.accent,
        onAccent: palette.onAccent,
      }),
    );
  }
  if (blocks.quotes.length > 0) {
    builders.push((top) => quotesBlock(blocks.quotes, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }
  if (blocks.points.length > 0) {
    builders.push((top) => pointsBlock(blocks.points, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }
  if (blocks.actions.length > 0) {
    builders.push((top) => actionsBlock(blocks.actions, { x: PAD, y: top, width: inner, accent: palette.accent }));
  }

  const flow = flowBlocks(y, BLOCK_GAP, builders);
  elements.push(...flow.elements);
  return { height: flow.bottom + PAD, elements };
}

/** spotlight: a full-bleed accent band with the headline, then the outline and
 * points beside the golden lines and follow-ups. */
function renderSpotlight({
  poster,
  palette,
  blocks,
  brand,
  dateLabel,
  durationLabel,
}: PosterContext): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const headlineLines = wrapAt(poster.headline, inner, 32, 3);
  const headlineSize = 32;
  const lineHeight = 42;
  const bandHeight = PAD + 18 + 22 + headlineLines.length * lineHeight + 14 + 32;

  const elements: ReactNode[] = [
    <rect key="band" x={0} y={0} width={CARD_W} height={bandHeight} fill={palette.accent} />,
    <circle key="band-dot" cx={PAD + 4} cy={PAD + 6} r={4} fill={palette.onAccent} fillOpacity={0.7} />,
    <text key="band-brand" x={PAD + 16} y={PAD + 11} fontSize={12} fontWeight={600} fill={palette.onAccent} fillOpacity={0.78}>
      {brand}
    </text>,
  ];
  let y = PAD + 18 + 22;
  for (const [index, line] of headlineLines.entries()) {
    elements.push(
      <text
        key={`band-headline-${index}`}
        x={PAD}
        y={y + headlineSize + index * lineHeight}
        fontSize={headlineSize}
        fontWeight={700}
        fill={palette.onAccent}
      >
        {line}
      </text>,
    );
  }
  y += headlineLines.length * lineHeight + 8;
  elements.push(
    <text key="band-meta" x={PAD} y={y + 14} fontSize={12} fill={palette.onAccent} fillOpacity={0.82}>
      {metaLabel(dateLabel, durationLabel)}
    </text>,
  );

  const bodyY = bandHeight + 36;
  const columnGap = 24;
  const columnWidth = (inner - columnGap) / 2;

  const leftBuilders: BlockBuilder[] = [];
  if (blocks.outline.length > 0) {
    leftBuilders.push((top) =>
      outlineBlock(blocks.outline, {
        x: PAD,
        y: top,
        width: columnWidth,
        accent: palette.accent,
        onAccent: palette.onAccent,
      }),
    );
  }
  if (blocks.points.length > 0) {
    leftBuilders.push((top) =>
      pointsBlock(blocks.points, { x: PAD, y: top, width: columnWidth, accent: palette.accent, size: 13 }),
    );
  }
  const left = flowBlocks(bodyY, 22, leftBuilders);
  elements.push(...left.elements);

  const rightX = PAD + columnWidth + columnGap;
  const rightBuilders: BlockBuilder[] = [];
  if (blocks.quotes.length > 0) {
    rightBuilders.push((top) =>
      quotesBlock(blocks.quotes, { x: rightX, y: top, width: columnWidth, accent: palette.accent, size: 18 }),
    );
  }
  if (blocks.actions.length > 0) {
    rightBuilders.push((top) =>
      actionsBlock(blocks.actions, { x: rightX, y: top, width: columnWidth, accent: palette.accent, size: 13 }),
    );
  }
  const right = flowBlocks(bodyY, 22, rightBuilders);
  elements.push(...right.elements);

  return { height: Math.max(left.bottom, right.bottom) + PAD, elements };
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
  const [generateFailed, setGenerateFailed] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setGenerateFailed(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/image-summary/generate`, { method: 'POST' });
      if (!response.ok) {
        setGenerateFailed(true);
        return;
      }
      router.refresh();
    } catch {
      setGenerateFailed(true);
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
      const bg = varValue('--surface');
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
          {generateFailed ? (
            <span className="text-xs text-[var(--danger)]" role="alert">
              {dict.generateFailed}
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
      {generateFailed ? (
        <p className="text-xs text-[var(--danger)] mb-2" role="alert" data-testid="imgsummary-generate-failed">
          {dict.generateFailed}
        </p>
      ) : null}
      {exportFailed ? (
        <p className="text-xs text-[var(--danger)] mb-2" role="alert" data-testid="imgsummary-export-failed">
          {dict.exportFailed}
        </p>
      ) : null}
      <div
        className="rounded-lg border border-border bg-surface p-3"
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
