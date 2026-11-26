'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { VersionHistory } from '@/components/VersionHistory';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

/**
 * Shareable summary-card image (图片总结), the poster sibling of the mind map:
 * the same summary call that writes the note also returns terse poster content
 * (headline + short one-line items), which this component renders as an
 * SVG card and can download as a PNG. Unlike the mind map it has no node
 * graph and no interaction beyond the toolbar — the card is meant to be read
 * and shared at a glance.
 */

export interface ImageSummaryPoster {
  headline: string;
  sections: Array<{ heading: string; items: string[] }>;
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

interface RenderedPoster {
  height: number;
  elements: ReactNode[];
}

/** Pure layout pass: turns the poster content into positioned SVG elements. */
function renderPoster(
  poster: ImageSummaryPoster,
  brand: string,
  dateLabel: string,
  durationLabel: string,
): RenderedPoster {
  const inner = CARD_W - PAD * 2;
  const elements: React.ReactNode[] = [];
  let y = PAD;

  // Brand row: accent dot + product name.
  elements.push(<circle key="brand-dot" cx={PAD + 4} cy={y + 6} r={4} fill="var(--accent)" />);
  elements.push(
    <text key="brand" x={PAD + 16} y={y + 11} fontSize={12} fontWeight={600} fill="var(--fg-muted)">
      {brand}
    </text>,
  );
  y += 18 + 20;

  // Headline: the meeting topic, at most two lines.
  const headlineLines = wrapText(poster.headline, inner, 2);
  for (const [index, line] of headlineLines.entries()) {
    elements.push(
      <text key={`h${index}`} x={PAD} y={y + 26} fontSize={28} fontWeight={700} fill="var(--fg)">
        {line}
      </text>,
    );
    y += 36;
  }
  y += LINE_GAP;

  // Meta line: date · duration, straight from the session row.
  elements.push(
    <text key="meta" x={PAD} y={y + 14} fontSize={13} fill="var(--fg-muted)">
      {[dateLabel, durationLabel].filter(Boolean).join(' · ')}
    </text>,
  );
  y += 14 + 24;

  elements.push(
    <line key="divider" x1={PAD} y1={y} x2={CARD_W - PAD} y2={y} stroke="var(--border)" strokeWidth={1} />,
  );
  y += 32;

  for (const [sectionIndex, section] of poster.sections.entries()) {
    // Section heading: accent bar + label.
    elements.push(
      <rect key={`s${sectionIndex}-bar`} x={PAD} y={y + 2} width={3} height={17} rx={1.5} fill="var(--accent)" />,
    );
    elements.push(
      <text
        key={`s${sectionIndex}-h`}
        x={PAD + 12}
        y={y + 15}
        fontSize={15}
        fontWeight={600}
        fill="var(--fg)"
      >
        {section.heading}
      </text>,
    );
    y += 22 + 12;

    for (const [itemIndex, item] of section.items.entries()) {
      const itemLines = wrapText(item, inner - 22, 2);
      elements.push(
        <circle key={`s${sectionIndex}-i${itemIndex}-dot`} cx={PAD + 5} cy={y + 8} r={2.5} fill="var(--accent)" />,
      );
      for (const [lineIndex, line] of itemLines.entries()) {
        elements.push(
          <text
            key={`s${sectionIndex}-i${itemIndex}-l${lineIndex}`}
            x={PAD + 16}
            y={y + 13 + lineIndex * 20}
            fontSize={14}
            fill="var(--fg)"
          >
            {line}
          </text>,
        );
      }
      y += itemLines.length * 20 + LINE_GAP;
    }
    y += 24;
  }

  return { height: y - 24 + PAD, elements };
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
