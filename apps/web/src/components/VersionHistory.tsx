'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Dictionary } from '@/lib/i18n';
import { apiFetch } from '@/lib/api-client';
import { Icon } from '@/components/Icon';
import { Modal } from '@/components/ui/modal';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** The four artifacts the API snapshots, one history each. */
export type VersionKind = 'transcript' | 'note' | 'mindmap' | 'imgsummary';
type VersionSource = 'transcribed' | 'generated' | 'edited' | 'accepted' | 'restored';

interface VersionSummary {
  id: string;
  revision: number;
  source: VersionSource;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

interface HistoryEntry extends VersionSummary {
  /** Formatted on the client only, so SSR and hydration agree. */
  when: string;
}

interface TranscriptPayload {
  language: string;
  segments: Array<{
    id: string;
    speakerName: string | null;
    speakerLabel: string | null;
    startMs: number;
    endMs: number;
    text: string;
  }>;
}

interface NotePayload {
  title: string;
  blocks: Array<{ type: string; text?: string; level?: number }>;
}

interface MindMapPayload {
  root: { label: string; tMs?: number; children?: MindMapPayload['root'][] };
}

interface ImageSummaryPayload {
  headline: string;
  sections: Array<{
    heading: string;
    items: Array<string | { text: string; detail?: string }>;
  }>;
  quotes?: string[];
  actions?: string[];
}

type Payload = TranscriptPayload | NotePayload | MindMapPayload | ImageSummaryPayload;

function formatSpan(ms: number): string {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function isTranscript(payload: Payload): payload is TranscriptPayload {
  return Array.isArray((payload as TranscriptPayload).segments);
}

function isNote(payload: Payload): payload is NotePayload {
  return typeof (payload as NotePayload).title === 'string' && Array.isArray((payload as NotePayload).blocks);
}


function isImageSummary(payload: Payload): payload is ImageSummaryPayload {
  return (
    typeof (payload as ImageSummaryPayload).headline === 'string' &&
    Array.isArray((payload as ImageSummaryPayload).sections)
  );
}

/** Poster versions preview: the topic, its chapters with their items, then the
 * golden lines and follow-ups the card also carries. */
function imageSummaryOutline(payload: ImageSummaryPayload) {
  return (
    <>
      <p className="ds-version-node font-semibold">{payload.headline}</p>
      <ul className="ds-version-outline">
        {payload.sections.map((section) => (
          <li key={section.heading}>
            <span className="ds-version-node">{section.heading}</span>
            <ul>
              {section.items.map((item, index) => {
                const text = typeof item === 'string' ? item : item.text;
                const detail = typeof item === 'string' ? undefined : item.detail;
                return (
                  <li key={`${index}-${text}`}>
                    <span className="ds-version-node">{text}</span>
                    {detail ? <span className="ds-version-node opacity-60"> — {detail}</span> : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {payload.quotes && payload.quotes.length > 0 ? (
        <ul className="ds-version-outline">
          {payload.quotes.map((quote, index) => (
            <li key={`quote-${index}`}>
              <span className="ds-version-node italic">“{quote}”</span>
            </li>
          ))}
        </ul>
      ) : null}
      {payload.actions && payload.actions.length > 0 ? (
        <ul className="ds-version-outline">
          {payload.actions.map((action, index) => (
            <li key={`action-${index}`}>
              <span className="ds-version-node">☐ {action}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
function mindMapOutline(node: MindMapPayload['root'], depth = 0) {
  return (
    <li key={`${depth}-${node.label}`}>
      <span className="ds-version-node">{node.label}</span>
      {node.children && node.children.length > 0 ? (
        <ul>{node.children.map((child) => mindMapOutline(child, depth + 1))}</ul>
      ) : null}
    </li>
  );
}

/** Notes are stored as blocks; render them as the markdown the editor saves. */
function noteMarkdown(payload: NotePayload): string {
  return payload.blocks
    .map((block) => {
      if (block.type === 'heading') return `${'#'.repeat(block.level ?? 1)} ${block.text ?? ''}`;
      if (block.type === 'bullet') return `- ${block.text ?? ''}`;
      return block.text ?? '';
    })
    .join('\n\n');
}

/**
 * History button for one artifact (transcript / note / mind map).
 *
 * Opening it lists the snapshots the API recorded for that artifact, newest
 * first; picking one shows it read-only next to the current state and offers to
 * restore it. The restore is itself a write, so it lands in the list too.
 */
export function VersionHistory({
  versions,
  sessionId,
  kind,
}: {
  versions: Dictionary['versions'];
  sessionId: string;
  kind: VersionKind;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [listError, setListError] = useState(false);
  const [preview, setPreview] = useState<{ summary: HistoryEntry; payload: Payload } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [status, setStatus] = useState<'restored' | 'failed' | null>(null);

  async function loadHistory() {
    setListError(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/versions?kind=${kind}`);
      if (!response.ok) throw new Error('history failed');
      const body = (await response.json()) as { versions: VersionSummary[] };
      setEntries(
        body.versions.map((version) => ({
          ...version,
          // Stable, locale-independent "MM-DD HH:mm" so SSR never runs this.
          when: new Date(version.createdAt)
            .toLocaleString(undefined, {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            })
            .replace(/\//g, '-'),
        })),
      );
    } catch {
      setListError(true);
    }
  }

  async function openHistory(next: boolean) {
    setOpen(next);
    if (next && !entries) await loadHistory();
  }

  async function view(summary: HistoryEntry) {
    setOpen(false);
    setPreviewLoading(true);
    setStatus(null);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/versions/${summary.id}`);
      if (!response.ok) throw new Error('version failed');
      const body = (await response.json()) as { payload: Payload };
      setPreview({ summary, payload: body.payload });
    } catch {
      setStatus('failed');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function restore() {
    if (!preview) return;
    setRestoring(true);
    try {
      const response = await apiFetch(
        `/api/sessions/${sessionId}/versions/${preview.summary.id}/restore`,
        { method: 'POST' },
      );
      if (!response.ok) throw new Error('restore failed');
      setPreview(null);
      setStatus('restored');
      await loadHistory();
      router.refresh();
    } catch {
      setStatus('failed');
    } finally {
      setRestoring(false);
    }
  }

  const isCurrent = preview !== null && entries !== null && entries[0]?.id === preview.summary.id;

  return (
    <span className="ds-version-history">
      <Popover open={open} onOpenChange={(next) => void openHistory(next)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            title={versions.title}
            data-testid={`version-history-${kind}`}
          >
            <Icon name="clock" size={14} />
            <span>{versions.open}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent width={300} className="ds-version-popover">
          <p className="ds-version-title">{versions.title}</p>
          {listError ? (
            <p className="error-banner" role="alert">{versions.failed}</p>
          ) : entries === null ? (
            <p className="field-hint" role="status">{versions.preview}</p>
          ) : entries.length === 0 ? (
            <p className="field-hint">{versions.empty}</p>
          ) : (
            <ul className="ds-version-list" data-testid={`version-list-${kind}`}>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="ds-version-item"
                    onClick={() => void view(entry)}
                    data-testid={`version-item-${entry.revision}`}
                  >
                    <span className="ds-version-revision">v{entry.revision}</span>
                    <span className="ds-version-meta">
                      <span>{versions.sources[entry.source] ?? entry.source}</span>
                      <span className="ds-version-when">{entry.when}</span>
                    </span>
                    {entries[0]?.id === entry.id ? (
                      <span className="ds-version-current">{versions.current}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="ds-version-hint">{versions.hint}</p>
        </PopoverContent>
      </Popover>

      {status === 'restored' ? (
        <span className="field-hint" role="status" data-testid={`version-status-${kind}`}>
          {versions.restored}
        </span>
      ) : null}
      {status === 'failed' ? (
        <span className="error-banner" role="alert" data-testid={`version-error-${kind}`}>
          {versions.failed}
        </span>
      ) : null}

      <Modal
        open={preview !== null}
        onDismiss={() => setPreview(null)}
        title={`${versions.preview}${preview ? ` · v${preview.summary.revision}` : ''}`}
        closeLabel={versions.close}
        testId={`version-preview-${kind}`}
      >
        {previewLoading ? <p className="field-hint" role="status">{versions.preview}</p> : null}
        {preview && isTranscript(preview.payload) ? (
          <ol className="ds-version-segments">
            {preview.payload.segments.map((segment) => (
              <li key={segment.id}>
                <span className="ds-version-time">{formatSpan(segment.startMs)}</span>
                <span className="ds-version-speaker">{segment.speakerName ?? segment.speakerLabel ?? ''}</span>
                <span>{segment.text}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {preview && isNote(preview.payload) ? (
          <div className="markdown-body" data-testid={`version-note-${preview.summary.revision}`}>
            <h4>{preview.payload.title}</h4>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{noteMarkdown(preview.payload)}</ReactMarkdown>
          </div>
        ) : null}
        {preview && isImageSummary(preview.payload) ? (
          <div data-testid={`version-poster-${preview.summary.revision}`}>
            {imageSummaryOutline(preview.payload)}
          </div>
        ) : null}
        {preview && !isTranscript(preview.payload) && !isNote(preview.payload) && !isImageSummary(preview.payload) ? (
          <ul className="ds-version-outline">
            {mindMapOutline((preview.payload as MindMapPayload).root)}
          </ul>
        ) : null}

        <footer className="ds-version-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void restore()}
            disabled={restoring || !preview || isCurrent}
            data-testid={`version-restore-${kind}`}
          >
            {restoring ? versions.restoring : versions.restore}
          </button>
          <button type="button" className="btn" onClick={() => setPreview(null)}>
            {versions.close}
          </button>
        </footer>
      </Modal>
    </span>
  );
}
