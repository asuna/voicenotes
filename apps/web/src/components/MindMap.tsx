'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface MindMapNodeDto {
  label: string;
  children?: MindMapNodeDto[];
}
export type MindMapRoot = MindMapNodeDto;
type MindMapDict = Dictionary['mindmap'];

const NODE_W = 190;
const NODE_H = 28;
const H_GAP = 56;
const ROW = 36;
const GAP = 12;
const MAX_LABEL = 26;

interface LaidOutNode {
  path: string;
  label: string;
  depth: number;
  x: number;
  y: number;
  children: LaidOutNode[];
  collapsed: boolean;
  hiddenCount: number;
}

/**
 * Interactive mind map: a left-to-right collapsible tree rendered as inline
 * SVG (no dependencies). Nodes toggle collapse on click; export serializes
 * the visible outline as a Markdown nested list.
 */
export function MindMap({
  dict,
  sessionId,
  sessionTitle,
  root,
  stale,
}: {
  dict: MindMapDict;
  sessionId: string;
  sessionTitle: string;
  root: MindMapRoot | null;
  stale: boolean;
}) {
  const router = useRouter();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [exportFailed, setExportFailed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateFailed, setGenerateFailed] = useState(false);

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

  const layout = useMemo(() => {
    if (!root) return null;
    const nodes: LaidOutNode[] = [];
    let width = 0;

    function place(node: MindMapNodeDto, path: string, depth: number, top: number): { y: number; height: number } {
      const isCollapsed = collapsed.has(path);
      const visibleChildren = node.children ?? [];
      let height = ROW;
      let y = top + ROW / 2;
      const laidOutChildren: LaidOutNode[] = [];
      if (visibleChildren.length > 0 && !isCollapsed) {
        let childTop = top;
        for (let i = 0; i < visibleChildren.length; i++) {
          const childPath = `${path}/${i}`;
          const result = place(visibleChildren[i]!, childPath, depth + 1, childTop);
          laidOutChildren.push(lastPlaced!);
          childTop += result.height + GAP;
        }
        y = (laidOutChildren[0]!.y + laidOutChildren[laidOutChildren.length - 1]!.y) / 2;
        height = childTop - GAP - top;
      }
      const x = depth * (NODE_W + H_GAP);
      width = Math.max(width, x + NODE_W);
      const laidOut: LaidOutNode = {
        path,
        label: node.label,
        depth,
        x,
        y,
        children: laidOutChildren,
        collapsed: isCollapsed,
        hiddenCount: isCollapsed ? countDescendants(node) : 0,
      };
      nodes.push(laidOut);
      lastPlaced = laidOut;
      return { y, height };
    }

    let lastPlaced: LaidOutNode | null = null;
    const rootResult = place(root, '', 0, 0);
    return { nodes, width, height: rootResult.height };
  }, [root, collapsed]);

  function toggle(path: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function toMarkdown(node: MindMapNodeDto, lines: string[], depth: number) {
    if (depth === 0) lines.push(`# ${node.label}`);
    else lines.push(`${'  '.repeat(depth - 1)}- ${node.label}`);
    for (const child of node.children ?? []) toMarkdown(child, lines, depth + 1);
  }

  function exportMarkdown() {
    if (!root) return;
    try {
      const lines: string[] = [];
      toMarkdown(root, lines, 0);
      const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const slug = sessionTitle.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'session';
      anchor.href = url;
      anchor.download = `mindmap-${slug}.md`;
      anchor.click();
      URL.revokeObjectURL(url);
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

  return (
    <div>
      <div className="section-heading">
        <h2 className="section-title m-0">{dict.title}</h2>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => setCollapsed(new Set())}
            data-testid="mindmap-expand"
          >
            <Icon name="merge" size={13} />
            <span>{dict.expandAll}</span>
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={() => {
              // Collapse every node that has children (root included).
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
          {triggerButton('mindmap-regenerate')}
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={exportMarkdown}
            data-testid="mindmap-export"
          >
            <Icon name="download" size={13} />
            <span>{dict.exportMd}</span>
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
      {exportFailed ? (
        <p className="text-xs text-[var(--danger)]" role="alert">
          {dict.exportFailed}
        </p>
      ) : null}
      {layout ? (
        <div className="overflow-auto rounded-[var(--radius)] border border-border bg-surface-muted p-3" data-testid="mindmap-canvas">
          <svg
            width={layout.width * zoom}
            height={layout.height * zoom}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            data-testid="mindmap-svg"
            role="img"
            aria-label={dict.title}
          >
            {layout.nodes.map((node) =>
              node.children.map((child) => (
                <path
                  key={`edge-${node.path}-${child.path}`}
                  d={`M ${node.x + NODE_W} ${node.y} C ${node.x + NODE_W + H_GAP / 2} ${node.y}, ${
                    child.x - H_GAP / 2
                  } ${child.y}, ${child.x} ${child.y}`}
                  fill="none"
                  stroke="var(--border)"
                  strokeWidth="1.5"
                />
              )),
            )}
            {layout.nodes.map((node) => (
              <g
                key={`node-${node.path}`}
                onClick={() => toggle(node.path)}
                style={{ cursor: (node.children.length > 0 || node.collapsed) ? 'pointer' : 'default' }}
                data-testid="mindmap-node"
                data-path={node.path}
              >
                {node.depth === 0 ? (
                  <rect x={node.x} y={node.y - NODE_H / 2} width={NODE_W} height={NODE_H} rx={7} fill="var(--accent)" />
                ) : (
                  <rect
                    x={node.x}
                    y={node.y - NODE_H / 2}
                    width={NODE_W}
                    height={NODE_H}
                    rx={7}
                    fill="var(--surface)"
                    stroke="var(--border)"
                  />
                )}
                <text
                  x={node.x + 12}
                  y={node.y + 4}
                  fontSize="12"
                  fill={node.depth === 0 ? 'var(--accent-text)' : 'var(--text)'}
                  fontWeight={node.depth === 0 ? 700 : 500}
                >
                  {node.label.length > MAX_LABEL ? `${node.label.slice(0, MAX_LABEL)}…` : node.label}
                  {node.collapsed && node.hiddenCount > 0 ? ` (+${node.hiddenCount})` : ''}
                </text>
                <title>{node.label}</title>
              </g>
            ))}
          </svg>
        </div>
      ) : null}
    </div>
  );
}

function countDescendants(node: MindMapNodeDto): number {
  return (node.children ?? []).reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}
