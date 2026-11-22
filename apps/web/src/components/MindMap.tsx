'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { VersionHistory } from '@/components/VersionHistory';
import { apiFetch } from '@/lib/api-client';
import { requestSeek } from '@/lib/player-seek';
import type { Dictionary } from '@/lib/i18n';

export interface MindMapNodeDto {
  label: string;
  /** First transcript mention — click the time chip to seek the recording. */
  tMs?: number;
  children?: MindMapNodeDto[];
}
export type MindMapRoot = MindMapNodeDto;
type MindMapDict = Dictionary['mindmap'];

const NODE_H = 28;
const LINE_H = 15;
const TEXT_PAD_X = 12;
const MAX_LINES = 4;
/** Single line up to W_MAX, wider boxes for longer labels; beyond that wrap. */
const W_MIN = 140;
const W_MAX = 320;
const H_GAP = 56;
const GAP = 12;
const K_MIN = 0.35;
const K_MAX = 2.5;

/** Categorical hues for first-level branches; descendants inherit. */
const PALETTE = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2'];

function branchColor(branch: number): string {
  return PALETTE[branch % PALETTE.length]!;
}

/** m:ss, or h:mm:ss past an hour — used on mind-map time chips and exports. */
function formatMindClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const charWidth = (ch: string): number => (ch.charCodeAt(0) > 0x2e80 ? 12.4 : 7);

function textWidth(text: string): number {
  let sum = 0;
  for (const ch of text) sum += charWidth(ch);
  return sum;
}

/**
 * Pixel-budget greedy wrapping: CJK chars (~12.4px) break anywhere, latin
 * words stay intact where possible. Over MAX_LINES the last line is
 * ellipsized. Deterministic on server and client (no DOM measuring).
 */
function wrapLabel(label: string, budgetPx: number): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  let line = '';
  let used = 0;
  let truncated = false;
  for (const ch of label) {
    const w = charWidth(ch);
    if (used + w > budgetPx && line !== '') {
      lines.push(line.replace(/\s+$/, ''));
      line = '';
      used = 0;
      if (lines.length === MAX_LINES) {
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
    const last = lines[lines.length - 1]!;
    let trimmed = last.replace(/[\s]+$/, '');
    while (trimmed.length > 1 && trimmed.split('').reduce((sum, c) => sum + charWidth(c), 0) > budgetPx - 9) {
      trimmed = trimmed.slice(0, -1);
    }
    lines[lines.length - 1] = `${trimmed}…`;
  }
  return { lines, truncated };
}

interface LaidOutNode {
  path: string;
  label: string;
  tMs?: number;
  lines: string[];
  w: number;
  h: number;
  depth: number;
  branch: number;
  x: number;
  y: number;
  children: LaidOutNode[];
  collapsed: boolean;
  hiddenCount: number;
}

interface ViewState {
  x: number;
  y: number;
  k: number;
}

function clampK(k: number): number {
  return Math.min(K_MAX, Math.max(K_MIN, k));
}

function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Interactive mind map: a left-to-right collapsible tree on a transform
 * canvas (drag to pan, wheel/pinch to zoom, toolbar for fine control).
 * Hierarchy and branches are colour-coded: the root is accent-filled, every
 * first-level branch gets its own hue (edges, outlines and tinted fills),
 * deeper nodes carry a branch-coloured indicator bar. Export serializes the
 * outline as a Markdown nested list.
 */
export function MindMap({
  dict,
  sessionId,
  sessionTitle,
  root,
  stale,
  versions,
  jumpHref,
}: {
  dict: MindMapDict;
  sessionId: string;
  sessionTitle: string;
  root: MindMapRoot | null;
  stale: boolean;
  /** Version history labels; the history button lives in the toolbar. */
  versions: Dictionary['versions'];
  /** Transcript-tab URL: time chips seek the recording then land here. */
  jumpHref: string;
}) {
  const router = useRouter();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [exportFailed, setExportFailed] = useState(false);
  /** Time chips are the seek affordance, so they start on; exports follow. */
  const [includeTimes, setIncludeTimes] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generateFailed, setGenerateFailed] = useState(false);
  const [view, setView] = useState<ViewState>({ x: 12, y: 12, k: 1 });
  // Expanded over the whole content area (right of the app sidebar) and native
  // fullscreen: phones only get fullscreen, where the map owns the screen.
  const [wide, setWide] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{
    moved: boolean;
    pan?: { px: number; py: number; vx: number; vy: number };
    pinch?: { dist: number; k: number; mid: { x: number; y: number }; vx: number; vy: number };
  } | null>(null);
  const suppressClickRef = useRef(false);
  // Node to keep visually anchored across a relayout (collapse/expand move
  // nodes; without re-panning the toggled node can leave the viewport).
  const anchorRef = useRef<{ path: string; relX: number; relY: number } | null>(null);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  // Wheel zoom must not scroll ancestors: attach natively, non-passive.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setView((v) => {
        const k = clampK(v.k * factor);
        const applied = k / v.k;
        return { k, x: cx - (cx - v.x) * applied, y: cy - (cy - v.y) * applied };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // Re-attach when the canvas moves between the card and the full-page layer.
  }, [wide]);

  useEffect(() => {
    // The sessions content column sits right of the sidebar; #main-content is
    // the fallback for surfaces without the merged sidebar.
    setPortalHost(
      document.querySelector<HTMLElement>('[data-testid="sessions-content"]') ??
        document.getElementById('main-content'),
    );
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === canvasRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  async function toggleFullscreen() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      if (document.fullscreenElement === canvas) {
        await document.exitFullscreen();
        return;
      }
      await canvas.requestFullscreen();
      if (window.matchMedia('(max-width: 767px)').matches) {
        // Best effort: phones read a mind map sideways. Browsers may refuse.
        const orientation = screen.orientation as (ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        }) | undefined;
        await orientation?.lock?.('landscape').catch(() => undefined);
      }
    } catch {
      // No Fullscreen API (or the request was refused): stay inline.
    }
  }

  const layout = useMemo(() => {
    if (!root) return null;
    const nodes: LaidOutNode[] = [];
    let width = 0;

    function place(
      node: MindMapNodeDto,
      path: string,
      depth: number,
      branch: number,
      top: number,
    ): { y: number; height: number } {
      const isCollapsed = collapsed.has(path);
      const hiddenCount = isCollapsed ? countDescendants(node) : 0;
      const suffix = isCollapsed && hiddenCount > 0 ? ` (+${hiddenCount})` : '';
      const text = node.label + suffix;
      // Prefer one line whose box stretches with the label; wrap only when
      // the label would blow past W_MAX.
      const single = textWidth(text) <= W_MAX - TEXT_PAD_X * 2;
      const lines = single ? [text] : wrapLabel(text, W_MAX - TEXT_PAD_X * 2).lines;
      const w = single
        ? Math.min(W_MAX, Math.max(W_MIN, Math.ceil(textWidth(text) + TEXT_PAD_X * 2)))
        : W_MAX;
      const nodeHeight = Math.max(NODE_H, lines.length * LINE_H + 13);
      const visibleChildren = node.children ?? [];
      let height = nodeHeight + 8;
      let y = top + nodeHeight / 2 + 4;
      const laidOutChildren: LaidOutNode[] = [];
      if (visibleChildren.length > 0 && !isCollapsed) {
        let childTop = top;
        for (let i = 0; i < visibleChildren.length; i++) {
          const childPath = `${path}/${i}`;
          const childBranch = depth === 0 ? i : branch;
          const result = place(visibleChildren[i]!, childPath, depth + 1, childBranch, childTop);
          laidOutChildren.push(lastPlaced!);
          childTop += result.height + GAP;
        }
        y = (laidOutChildren[0]!.y + laidOutChildren[laidOutChildren.length - 1]!.y) / 2;
        height = childTop - GAP - top;
      }
      const x = depth * (W_MAX + H_GAP);
      width = Math.max(width, x + W_MAX);
      const laidOut: LaidOutNode = {
        path,
        label: node.label,
        tMs: node.tMs,
        lines,
        w,
        h: nodeHeight,
        depth,
        branch,
        x,
        y,
        children: laidOutChildren,
        collapsed: isCollapsed,
        hiddenCount,
      };
      nodes.push(laidOut);
      lastPlaced = laidOut;
      return { y, height };
    }

    let lastPlaced: LaidOutNode | null = null;
    const rootResult = place(root, '', 0, -1, 0);
    return { nodes, width, height: rootResult.height };
  }, [root, collapsed]);

  // Re-pan so the anchored node keeps its on-canvas position after the
  // relayout — collapsing pulls nodes toward the origin, which is often
  // outside the current viewport.
  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor || !layout) return;
    anchorRef.current = null;
    const node = layout.nodes.find((n) => n.path === anchor.path);
    if (!node) return;
    setView((v) => ({ ...v, x: anchor.relX - node.x * v.k, y: anchor.relY - node.y * v.k }));
  }, [layout]);

  function anchorNode(path: string) {
    const node = layout?.nodes.find((n) => n.path === path);
    if (!node) {
      anchorRef.current = null;
      return;
    }
    anchorRef.current = {
      path: node.path,
      relX: viewRef.current.x + node.x * viewRef.current.k,
      relY: viewRef.current.y + node.y * viewRef.current.k,
    };
  }

  function toggle(path: string) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    anchorNode(path);
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function zoomAt(cx: number, cy: number, factor: number) {
    setView((v) => {
      const k = clampK(v.k * factor);
      const applied = k / v.k;
      return { k, x: cx - (cx - v.x) * applied, y: cy - (cy - v.y) * applied };
    });
  }

  /** Centre the whole map in the current canvas, never zooming past 100%. */
  function fitToCanvas() {
    const canvas = canvasRef.current;
    if (!canvas || !layout) return;
    const pad = 24;
    const k = clampK(
      Math.min(
        1,
        (canvas.clientWidth - pad * 2) / Math.max(1, layout.width),
        (canvas.clientHeight - pad * 2) / Math.max(1, layout.height),
      ),
    );
    setView({
      x: (canvas.clientWidth - layout.width * k) / 2,
      y: (canvas.clientHeight - layout.height * k) / 2,
      k,
    });
  }

  // Entering the full-page layer or fullscreen changes the canvas size, so the
  // map is refitted (and on rotation/resize while it owns the screen).
  useEffect(() => {
    if (!wide && !fullscreen) return;
    const frame = requestAnimationFrame(() => fitToCanvas());
    const onResize = () => fitToCanvas();
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
    // fitToCanvas reads layout and refs; re-run when the canvas appears/moves.
  }, [wide, fullscreen, layout]);

  function zoomFromCenter(factor: number) {
    const rect = canvasRef.current?.getBoundingClientRect();
    const cx = rect ? rect.width / 2 : 0;
    const cy = rect ? rect.height / 2 : 0;
    zoomAt(cx, cy, factor);
  }

  // Gestures track on window (NOT pointer capture: capture would retarget
  // clicks away from nodes/toolbar buttons). Toolbar presses skip panning.
  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if ((event.target as Element).closest('button')) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    suppressClickRef.current = false;
    const pts = [...pointers.current.values()];
    if (pts.length === 2) {
      gestureRef.current = {
        moved: true,
        pinch: {
          dist: pointerDistance(pts[0]!, pts[1]!),
          k: viewRef.current.k,
          mid: { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2 },
          vx: viewRef.current.x,
          vy: viewRef.current.y,
        },
      };
    } else {
      gestureRef.current = {
        moved: false,
        pan: { px: event.clientX, py: event.clientY, vx: viewRef.current.x, vy: viewRef.current.y },
      };
    }

    const onMove = (e: PointerEvent) => {
      if (!gestureRef.current || !pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const rect = canvasRef.current?.getBoundingClientRect();
      if (gestureRef.current.pinch && pointers.current.size >= 2) {
        const current = [...pointers.current.values()];
        const pinch = gestureRef.current.pinch;
        const distance = pointerDistance(current[0]!, current[1]!);
        const midX = (current[0]!.x + current[1]!.x) / 2 - (rect?.left ?? 0);
        const midY = (current[0]!.y + current[1]!.y) / 2 - (rect?.top ?? 0);
        const k = clampK(pinch.k * (distance / Math.max(pinch.dist, 1)));
        const applied = k / pinch.k;
        const panX = (current[0]!.x + current[1]!.x) / 2 - pinch.mid.x;
        const panY = (current[0]!.y + current[1]!.y) / 2 - pinch.mid.y;
        setView({ k, x: midX - (midX - pinch.vx) * applied + panX, y: midY - (midY - pinch.vy) * applied + panY });
        return;
      }
      const pan = gestureRef.current.pan;
      if (!pan) return;
      const dx = e.clientX - pan.px;
      const dy = e.clientY - pan.py;
      if (Math.abs(dx) + Math.abs(dy) > 3) gestureRef.current.moved = true;
      setView((v) => ({ ...v, x: pan.vx + dx, y: pan.vy + dy }));
    };
    const onUp = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size === 0) {
        if (gestureRef.current?.moved) suppressClickRef.current = true;
        gestureRef.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /**
   * PNG export: serialize the inline SVG (resolving CSS custom properties to
   * concrete colours — standalone images cannot read the theme), rasterize
   * at 2x and download. Exports the whole map, independent of pan/zoom.
   */
  async function exportPng() {
    const svgEl = canvasRef.current?.querySelector('svg');
    if (!svgEl || !layout) return;
    try {
      // A standalone image cannot read the theme, so every `var(--x)` — including
      // ones added later, like the time chip's `--accent-muted` — is replaced.
      const computed = getComputedStyle(document.documentElement);
      const varValue = (name: string, fallback?: string): string =>
        computed.getPropertyValue(name).trim() || fallback?.trim() || '#cccccc';
      const resolveVars = (text: string): string =>
        text.replace(
          /var\((--[A-Za-z0-9-]+)(?:\s*,\s*([^)]*))?\)/g,
          (_match, name: string, fallback?: string) => varValue(name, fallback),
        );
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(layout.width));
      clone.setAttribute('height', String(layout.height));
      clone.setAttribute(
        'font-family',
        'ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
      );
      const bg = varValue('--surface-muted');
      let markup = resolveVars(new XMLSerializer().serializeToString(clone));
      const openEnd = markup.indexOf('>');
      markup = `${markup.slice(0, openEnd)}><rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="${bg}" />${markup.slice(openEnd + 1)}`;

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
      raster.width = layout.width * scale;
      raster.height = layout.height * scale;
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
      download.download = `mindmap-${slug}.png`;
      download.click();
      URL.revokeObjectURL(download.href);
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  }

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setGenerateFailed(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/mindmap/generate`, { method: 'POST' });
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
      <span>{generating ? dict.generating : root ? dict.regenerate : dict.generate}</span>
    </button>
  );

  function toMarkdown(node: MindMapNodeDto, lines: string[], depth: number, withTimes: boolean) {
    if (depth === 0) lines.push(`# ${node.label}`);
    else {
      const time = withTimes && node.tMs != null ? ` (${formatMindClock(node.tMs)})` : '';
      lines.push(`${'  '.repeat(depth - 1)}- ${node.label}${time}`);
    }
    for (const child of node.children ?? []) toMarkdown(child, lines, depth + 1, withTimes);
  }

  /**
   * Mermaid `mindmap` diagram of the whole outline. Every node gets an explicit
   * id and a quoted label so brackets, parentheses, CJK and quotes in labels
   * cannot be read as diagram syntax; indentation carries the hierarchy.
   */
  function toMermaid(
    node: MindMapNodeDto,
    lines: string[],
    depth: number,
    counter: { next: number },
    withTimes: boolean,
  ) {
    const id = `n${counter.next++}`;
    const label = node.label.replace(/"/g, "'").replace(/\s+/g, ' ').trim();
    const time = withTimes && depth > 0 && node.tMs != null ? ` (${formatMindClock(node.tMs)})` : '';
    lines.push(`${'  '.repeat(depth)}${id}["${label}${time}"]`);
    for (const child of node.children ?? []) toMermaid(child, lines, depth + 1, counter, withTimes);
  }

  function downloadText(text: string, mime: string, filename: string): void {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const exportSlug = sessionTitle.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'session';

  function exportMarkdown() {
    if (!root) return;
    try {
      const lines: string[] = [];
      toMarkdown(root, lines, 0, includeTimes);
      downloadText(lines.join('\n') + '\n', 'text/markdown', `mindmap-${exportSlug}.md`);
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  }

  function exportMermaid() {
    if (!root) return;
    try {
      const lines: string[] = ['mindmap'];
      toMermaid(root, lines, 0, { next: 0 }, includeTimes);
      downloadText(lines.join('\n') + '\n', 'text/plain', `mindmap-${exportSlug}.mmd`);
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  }

  if (!root) {
    return (
      <div>
        <div className="section-heading">
          <h2 className="section-title m-0">{dict.title}</h2>
        </div>
        <p className="empty-state" data-testid="mindmap-empty">
          {dict.empty}
        </p>
        <div className="flex items-center gap-2">
          {triggerButton('mindmap-generate')}
          {generateFailed ? (
            <span className="text-xs text-[var(--danger)]" role="alert">
              {dict.generateFailed}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  const panel = (
    <>
      <div className="section-heading flex-wrap">
        <h2 className="section-title m-0 flex-none whitespace-nowrap">{dict.title}</h2>
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <VersionHistory versions={versions} sessionId={sessionId} kind="mindmap" />
          {triggerButton('mindmap-regenerate')}
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ds-desktop-only"
            aria-pressed={wide}
            onClick={() => setWide((prev) => !prev)}
            data-testid="mindmap-widen"
          >
            <Icon name={wide ? 'close' : 'expand'} size={13} />
            <span>{wide ? dict.widenExit : dict.widen}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            aria-pressed={fullscreen}
            onClick={() => void toggleFullscreen()}
            data-testid="mindmap-fullscreen"
          >
            <Icon name={fullscreen ? 'close' : 'expand'} size={13} />
            <span>{fullscreen ? dict.fullscreenExit : dict.fullscreen}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => {
              anchorNode('');
              setCollapsed(new Set());
            }}
            data-testid="mindmap-expand"
          >
            <Icon name="merge" size={13} />
            <span>{dict.expandAll}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => {
              anchorNode('');
              const all = new Set<string>();
              const walk = (node: MindMapNodeDto, path: string) => {
                if ((node.children?.length ?? 0) > 0) {
                  all.add(path);
                  node.children!.forEach((child, i) => walk(child, `${path}/${i}`));
                }
              };
              walk(root, '');
              setCollapsed(all);
            }}
            data-testid="mindmap-collapse"
          >
            <Icon name="check" size={13} />
            <span>{dict.collapseAll}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-toggle"
            aria-pressed={includeTimes}
            title={dict.includeTimesHint}
            onClick={() => setIncludeTimes((value) => !value)}
            data-testid="mindmap-times"
          >
            <Icon name="clock" size={13} />
            <span>{dict.includeTimes}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={exportMarkdown}
            data-testid="mindmap-export"
          >
            <Icon name="download" size={13} />
            <span>{dict.exportMd}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={exportMermaid}
            data-testid="mindmap-export-mermaid"
          >
            <Icon name="download" size={13} />
            <span>{dict.exportMermaid}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => void exportPng()}
            data-testid="mindmap-export-png"
          >
            <Icon name="download" size={13} />
            <span>{dict.exportPng}</span>
          </button>
        </span>
      </div>
      <p className="session-meta mt-0 mb-2">{dict.hint}</p>
      {stale ? (
        <p className="error-banner" data-testid="mindmap-stale">
          {dict.stale}
        </p>
      ) : null}
      {generateFailed ? (
        <p className="text-xs text-[var(--danger)] mb-2" role="alert" data-testid="mindmap-generate-failed">
          {dict.generateFailed}
        </p>
      ) : null}
      {layout ? (
        <div className={wide ? 'relative flex-1 min-h-0' : 'relative'}>
          <div
            ref={canvasRef}
            className="mindmap-canvas relative select-none touch-none overflow-hidden rounded-[var(--radius)] border border-border bg-surface-muted cursor-grab active:cursor-grabbing"
            style={{ height: wide ? '100%' : 440 }}
            onPointerDown={onPointerDown}
            onDoubleClick={() => setView({ x: 12, y: 12, k: 1 })}
            data-testid="mindmap-canvas"
          >
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
                transformOrigin: '0 0',
              }}
              data-testid="mindmap-viewport"
            >
              <svg
                width={layout.width}
                height={layout.height}
                data-testid="mindmap-svg"
                role="img"
                aria-label={dict.title}
              >
                {layout.nodes.map((node) =>
                  node.children.map((child) => (
                    <path
                      key={`edge-${node.path}-${child.path}`}
                      d={`M ${node.x + node.w} ${node.y} C ${node.x + node.w + H_GAP / 2} ${node.y}, ${
                        child.x - H_GAP / 2
                      } ${child.y}, ${child.x} ${child.y}`}
                      fill="none"
                      stroke={child.branch >= 0 ? branchColor(child.branch) : 'var(--border)'}
                      strokeOpacity={child.branch >= 0 ? 0.55 : 1}
                      strokeWidth="1.5"
                    />
                  )),
                )}
                {layout.nodes.map((node) => (
                  <g
                    key={`node-${node.path}`}
                    onClick={() => toggle(node.path)}
                    style={{
                      cursor:
                        (node.children.length > 0 || node.collapsed) && !gestureRef.current?.moved
                          ? 'pointer'
                          : 'default',
                    }}
                    data-testid="mindmap-node"
                    data-path={node.path}
                    data-depth={node.depth}
                  >
                    {(() => {
                      const rectY = node.y - node.h / 2;
                      const barH = Math.min(20, node.h - 8);
                      const textTop = node.y - (node.lines.length * LINE_H) / 2;
                      return (
                        <>
                          {node.depth === 0 ? (
                            <rect x={node.x} y={rectY} width={node.w} height={node.h} rx={7} fill="var(--accent)" />
                          ) : node.depth === 1 ? (
                            <rect
                              x={node.x}
                              y={rectY}
                              width={node.w}
                              height={node.h}
                              rx={7}
                              fill={branchColor(node.branch)}
                              fillOpacity={0.14}
                              stroke={branchColor(node.branch)}
                              strokeWidth={1.5}
                            />
                          ) : (
                            <>
                              <rect
                                x={node.x}
                                y={rectY}
                                width={node.w}
                                height={node.h}
                                rx={7}
                                fill="var(--surface)"
                                stroke="var(--border)"
                              />
                              {node.branch >= 0 ? (
                                <rect
                                  x={node.x + 1}
                                  y={node.y - barH / 2}
                                  width={3.5}
                                  height={barH}
                                  rx={2}
                                  fill={branchColor(node.branch)}
                                  fillOpacity={0.8}
                                />
                              ) : null}
                            </>
                          )}
                          <text
                            x={node.x + TEXT_PAD_X}
                            fontSize="12"
                            fill={node.depth === 0 ? 'var(--accent-text)' : 'var(--text)'}
                            fontWeight={node.depth <= 1 ? 700 : 500}
                          >
                            {node.lines.map((line, i) => (
                              <tspan key={i} x={node.x + TEXT_PAD_X} y={textTop + i * LINE_H + 11}>
                                {line}
                              </tspan>
                            ))}
                          </text>
                        </>
                      );
                    })()}
                    {(() => {
                      if (!includeTimes || node.tMs == null || node.depth === 0) return null;
                      const timeLabel = formatMindClock(node.tMs);
                      const chipW = Math.max(30, Math.ceil(timeLabel.length * 5.6) + 12);
                      return (
                        <g
                          transform={`translate(${node.x + node.w + 6}, ${node.y - 8})`}
                          onClick={(event) => {
                            event.stopPropagation();
                            requestSeek(sessionId, node.tMs!);
                            router.push(jumpHref);
                          }}
                          style={{ cursor: 'pointer' }}
                          role="button"
                          aria-label={dict.jumpTo.replace('{time}', timeLabel)}
                          data-testid="mindmap-node-time"
                          data-ms={node.tMs}
                        >
                          <rect
                            width={chipW}
                            height={16}
                            rx={8}
                            fill="var(--accent-muted)"
                            stroke="var(--accent)"
                            strokeOpacity={0.5}
                          />
                          <text
                            x={chipW / 2}
                            y={11.5}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight={600}
                            fill="var(--accent)"
                          >
                            {timeLabel}
                          </text>
                          <title>{dict.jumpTo.replace('{time}', timeLabel)}</title>
                        </g>
                      );
                    })()}
                    <title>{node.label}</title>
                  </g>
                ))}
              </svg>
            </div>
            <div className="ds-card absolute right-2 top-2 z-10 flex items-center gap-0.5 p-0.5">
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                aria-label={dict.zoomOut}
                title={dict.zoomOut}
                onClick={() => zoomFromCenter(1 / 1.2)}
                data-testid="mindmap-zoom-out"
              >
                −
              </button>
              <span className="w-10 text-center text-[11px] tabular-nums text-fg-muted" data-testid="mindmap-zoom-label">
                {Math.round(view.k * 100)}%
              </span>
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                aria-label={dict.zoomIn}
                title={dict.zoomIn}
                onClick={() => zoomFromCenter(1.2)}
                data-testid="mindmap-zoom-in"
              >
                +
              </button>
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                aria-label={dict.zoomReset}
                title={dict.zoomReset}
                onClick={() => setView({ x: 12, y: 12, k: 1 })}
                data-testid="mindmap-zoom-reset"
              >
                <Icon name="merge" size={13} />
              </button>
              {/* The header buttons sit outside the fullscreen element, so the
                  canvas carries its own way out (Escape works too). */}
              {fullscreen ? (
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                  aria-label={dict.fullscreenExit}
                  title={dict.fullscreenExit}
                  onClick={() => void toggleFullscreen()}
                  data-testid="mindmap-exit-fullscreen"
                >
                  <Icon name="close" size={13} />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );

  if (wide && portalHost) {
    // Portalled into #main-content (position: relative) so the layer covers
    // everything right of the sidebar without touching the sidebar itself.
    return createPortal(
      <div className="mindmap-fullbleed" data-testid="mindmap-fullbleed">
        {panel}
      </div>,
      portalHost,
    );
  }
  return <div>{panel}</div>;
}

function countDescendants(node: MindMapNodeDto): number {
  return (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}
