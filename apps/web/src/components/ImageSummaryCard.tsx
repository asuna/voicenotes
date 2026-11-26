'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { VersionHistory } from '@/components/VersionHistory';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import type {
  ImageSummaryLayout,
  ImageSummaryPalette,
  ImageSummarySection,
  ImageSummaryStat,
} from '@voicenotes/domain';

/**
 * Shareable summary-card image (图片总结), the poster sibling of the mind map:
 * the same summary call that writes the note also returns terse poster content
 * (headline + short one-line items), which this component renders as an SVG
 * card and can download as a PNG. The summarizer also picks a layout template
 * and an accent palette per card, and the server rotates both away from the
 * previous card, so regenerating a session never produces the same poster
 * twice. Unlike the mind map there is no node graph and no interaction beyond
 * the toolbar — the card is meant to be read and shared at a glance.
 */
export interface ImageSummaryPoster {
  headline: string;
  sections: ImageSummarySection[];
  stats?: ImageSummaryStat[];
  layout?: ImageSummaryLayout;
  palette?: ImageSummaryPalette;
}

type ImageSummaryDict = Dictionary['imgsummary'];

const CARD_W = 720;
const PAD = 48;
const LINE_GAP = 8;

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

interface SectionBlockOptions {
  x: number;
  y: number;
  width: number;
  accent: string;
  headingSize: number;
  itemSize: number;
  /** Accent bar beside each heading — the stacked/column look. */
  bar?: boolean;
  headingFill?: string;
  itemFill?: string;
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
  const lines = wrapText(text, options.width, options.maxLines);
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

/** Section rows: heading (optionally accent-barred) plus one-line items. */
function sectionsBlock(sections: ImageSummarySection[], options: SectionBlockOptions): Block {
  const bar = options.bar ?? true;
  const headingFill = options.headingFill ?? 'var(--fg)';
  const itemFill = options.itemFill ?? 'var(--fg)';
  const itemLineHeight = options.itemSize + 6;
  const indent = bar ? 16 : 12;
  const elements: ReactNode[] = [];
  let y = options.y;

  for (const [sectionIndex, section] of sections.entries()) {
    if (sectionIndex > 0) y += 18;
    if (bar) {
      elements.push(
        <rect
          key={`bar-${sectionIndex}`}
          x={options.x}
          y={y + 2}
          width={3}
          height={options.headingSize + 2}
          rx={1.5}
          fill={options.accent}
        />,
      );
    }
    elements.push(
      <text
        key={`heading-${sectionIndex}`}
        x={options.x + (bar ? 12 : 0)}
        y={y + options.headingSize}
        fontSize={options.headingSize}
        fontWeight={600}
        fill={headingFill}
      >
        {section.heading}
      </text>,
    );
    y += options.headingSize + 10;
    for (const [itemIndex, item] of section.items.entries()) {
      const lines = wrapText(item, options.width - indent, 2);
      elements.push(
        <circle
          key={`dot-${sectionIndex}-${itemIndex}`}
          cx={options.x + 4}
          cy={y + options.itemSize * 0.6}
          r={2.5}
          fill={options.accent}
        />,
      );
      for (const [lineIndex, line] of lines.entries()) {
        elements.push(
          <text
            key={`item-${sectionIndex}-${itemIndex}-${lineIndex}`}
            x={options.x + indent}
            y={y + options.itemSize - 1 + lineIndex * itemLineHeight}
            fontSize={options.itemSize}
            fill={itemFill}
          >
            {line}
          </text>,
        );
      }
      y += lines.length * itemLineHeight + 4;
    }
  }

  return { elements, height: y - options.y };
}

/** Splits section rows into two columns of roughly even item weight. */
function balanceColumns(
  sections: ImageSummarySection[],
): [ImageSummarySection[], ImageSummarySection[]] {
  const total = sections.reduce((count, section) => count + section.items.length, 0);
  const left: ImageSummarySection[] = [];
  let items = 0;
  for (const section of sections) {
    if (left.length > 0 && items + section.items.length > total / 2) break;
    left.push(section);
    items += section.items.length;
  }
  return [left, sections.slice(left.length)];
}

interface PosterContext {
  poster: ImageSummaryPoster;
  palette: Palette;
  brand: string;
  dateLabel: string;
  durationLabel: string;
}

/** stack: brand, big headline, meta, then every section in one column. */
function renderStack({ poster, palette, brand, dateLabel, durationLabel }: PosterContext): RenderedPoster {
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
  y += headline.height + LINE_GAP;

  elements.push(
    <text key="meta" x={PAD} y={y + 14} fontSize={13} fill="var(--fg-muted)">
      {metaLabel(dateLabel, durationLabel)}
    </text>,
  );
  y += 14 + 24;
  elements.push(
    <line key="divider" x1={PAD} y1={y} x2={CARD_W - PAD} y2={y} stroke="var(--border)" strokeWidth={1} />,
  );
  y += 32;

  const body = sectionsBlock(poster.sections, {
    x: PAD,
    y,
    width: inner,
    accent: palette.accent,
    headingSize: 15,
    itemSize: 14,
  });
  elements.push(...body.elements);
  return { height: y + body.height + PAD, elements };
}

/** split: a left rail of big-number tiles (or the lead section when the
 * transcript has no figures) beside the remaining sections. */
function renderSplit({ poster, palette, brand, dateLabel, durationLabel }: PosterContext): RenderedPoster {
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
  y += headline.height + 28;

  const railTop = y;
  const stats = poster.stats?.slice(0, 2) ?? [];
  const railSections = stats.length === 0 ? poster.sections.slice(0, 1) : [];
  const rightSections = stats.length === 0 ? poster.sections.slice(1) : poster.sections;
  const railElements: ReactNode[] = [];
  let railHeight: number;

  if (stats.length > 0) {
    let tileY = railTop + 24;
    for (const [index, stat] of stats.entries()) {
      railElements.push(
        <text
          key={`stat-value-${index}`}
          x={PAD + 22}
          y={tileY + 32}
          fontSize={34}
          fontWeight={700}
          fill={palette.accent}
        >
          {stat.value}
        </text>,
        <text key={`stat-label-${index}`} x={PAD + 22} y={tileY + 54} fontSize={12} fill="var(--fg-muted)">
          {stat.label}
        </text>,
      );
      if (index === 0 && stats.length > 1) {
        railElements.push(
          <line
            key="stat-divider"
            x1={PAD + 22}
            y1={tileY + 68}
            x2={PAD + railWidth - 22}
            y2={tileY + 68}
            stroke={palette.accent}
            strokeOpacity={0.25}
            strokeWidth={1}
          />,
        );
        tileY += 68 + 10;
      } else {
        tileY += 58;
      }
    }
    railHeight = tileY - railTop + 18;
  } else {
    const lead = sectionsBlock(railSections, {
      x: PAD + 20,
      y: railTop + 20,
      width: railWidth - 40,
      accent: palette.accent,
      headingSize: 13,
      itemSize: 12,
    });
    railElements.push(...lead.elements);
    railHeight = lead.height + 40;
  }

  elements.push(
    <rect
      key="rail-panel"
      x={PAD}
      y={railTop}
      width={railWidth}
      height={Math.max(railHeight, 48)}
      rx={14}
      fill={palette.accent}
      fillOpacity={0.09}
      stroke={palette.accent}
      strokeOpacity={0.22}
    />,
  );
  elements.push(...railElements);

  const right = sectionsBlock(rightSections, {
    x: PAD + railWidth + columnGap,
    y: railTop,
    width: rightWidth,
    accent: palette.accent,
    headingSize: 14,
    itemSize: 13,
  });
  elements.push(...right.elements);

  return { height: railTop + Math.max(railHeight, right.height) + PAD, elements };
}

/** timeline: numbered rail with one node per section — reads as a sequence. */
function renderTimeline({
  poster,
  palette,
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

  const railX = PAD + 11;
  const contentX = PAD + 34;
  const itemWidth = inner - 34;
  const nodes: Array<{ y: number; elements: ReactNode[] }> = [];
  let cursor = y;

  for (const [sectionIndex, section] of poster.sections.entries()) {
    const nodeY = cursor + 12;
    const blockElements: ReactNode[] = [
      <text key={`heading-${sectionIndex}`} x={contentX} y={nodeY + 4} fontSize={15} fontWeight={600} fill="var(--fg)">
        {section.heading}
      </text>,
    ];
    let itemY = nodeY + 24;
    for (const [itemIndex, item] of section.items.entries()) {
      const lines = wrapText(item, itemWidth, 2);
      for (const [lineIndex, line] of lines.entries()) {
        blockElements.push(
          <text
            key={`item-${sectionIndex}-${itemIndex}-${lineIndex}`}
            x={contentX}
            y={itemY + 13 + lineIndex * 20}
            fontSize={14}
            fill="var(--fg)"
          >
            {line}
          </text>,
        );
      }
      itemY += lines.length * 20 + 4;
    }
    nodes.push({ y: nodeY, elements: blockElements });
    cursor = itemY + 22;
  }

  const lastNode = nodes[nodes.length - 1];
  if (nodes.length > 1) {
    elements.push(
      <line
        key="rail"
        x1={railX}
        y1={nodes[0]!.y}
        x2={railX}
        y2={lastNode!.y}
        stroke={palette.accent}
        strokeOpacity={0.3}
        strokeWidth={2}
      />,
    );
  }
  for (const [index, node] of nodes.entries()) {
    elements.push(
      <circle key={`node-${index}`} cx={railX} cy={node.y} r={11} fill={palette.accent} />,
      <text
        key={`node-number-${index}`}
        x={railX}
        y={node.y + 4}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        fill={palette.onAccent}
      >
        {index + 1}
      </text>,
    );
    elements.push(...node.elements);
  }

  return { height: cursor - 22 + PAD, elements };
}

/** spotlight: full-bleed accent band with the headline, sections in two columns. */
function renderSpotlight({
  poster,
  palette,
  brand,
  dateLabel,
  durationLabel,
}: PosterContext): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const headlineLines = wrapText(poster.headline, inner, 3);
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
  const [leftSections, rightSections] = balanceColumns(poster.sections);
  const columns = rightSections.length === 0 ? [poster.sections] : [leftSections, rightSections];
  let bottom = bodyY;

  for (const [index, column] of columns.entries()) {
    const block = sectionsBlock(column, {
      x: PAD + index * (columnWidth + columnGap),
      y: bodyY,
      width: columns.length === 1 ? inner : columnWidth,
      accent: palette.accent,
      headingSize: 14,
      itemSize: 13,
    });
    elements.push(...block.elements);
    bottom = Math.max(bottom, bodyY + block.height);
  }

  return { height: bottom + PAD, elements };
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
