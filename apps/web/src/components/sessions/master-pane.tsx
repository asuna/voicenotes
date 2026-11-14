'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { StatusBadge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { UploadForm } from '@/components/UploadForm';
import { Recorder } from '@/components/Recorder';

export interface SessionListItem {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  status: string;
  speakers: string[];
  tags: string[];
}

const ACTIVE_STATUSES = new Set([
  'queued_transcription',
  'transcribing',
  'queued_note',
  'generating_note',
]);

type Filter = 'all' | 'active' | 'done';

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Master pane of the sessions workspace: search (server-side, URL-driven),
 * status filter, stat chips, and the session list. Selecting a session pushes
 * ?selected= so the reading pane re-renders server-side.
 */
export function SessionsMasterPane({
  hideOnMobile = false,
  dict,
  locale,
  sessions,
  selectedId,
  query,
  monthDurationLabel,
  transcriptionProvider,
}: {
  dict: Dictionary;
  locale: string;
  sessions: SessionListItem[];
  selectedId: string | null;
  query: string;
  monthDurationLabel: string;
  hideOnMobile?: boolean;
  /** Effective transcription provider, so quick capture can refuse early. */
  transcriptionProvider: { provider: string; model: string } | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [capture, setCapture] = useState<'upload' | 'record' | null>(null);
  // A finished upload/recording navigates to the new session; drop the dialog.
  useEffect(() => {
    setCapture(null);
  }, [pathname, selectedId]);
  const formRef = useRef<HTMLFormElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState(query);

  function onDraftChange(next: string) {
    setDraft(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => formRef.current?.requestSubmit(), 400);
  }
  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [locale],
  );

  function buildParams(next: { q?: string; selected?: string | null }): string {
    const params = new URLSearchParams();
    const q = next.q ?? draft.trim();
    if (q) params.set('q', q);
    const selected = next.selected !== undefined ? next.selected : selectedId;
    if (selected) params.set('selected', selected);
    params.set('tab', 'transcript');
    return params.toString();
  }

  function applySearch(next: string) {
    setDraft(next);
    router.replace(`/sessions?${buildParams({ q: next.trim() })}`, { scroll: false });
  }

  const counts = useMemo(
    () => ({
      all: sessions.length,
      active: sessions.filter((session) => ACTIVE_STATUSES.has(session.status)).length,
      done: sessions.filter((session) => session.status === 'completed').length,
    }),
    [sessions],
  );

  const visible = useMemo(
    () =>
      sessions.filter((session) => {
        if (filter === 'active') return ACTIVE_STATUSES.has(session.status);
        if (filter === 'done') return session.status === 'completed';
        return true;
      }),
    [sessions, filter],
  );

  const filters: Array<{ key: Filter; label: string; count: number }> = [
    { key: 'all', label: dict.sessions.filterAll, count: counts.all },
    { key: 'active', label: dict.sessions.filterActive, count: counts.active },
    { key: 'done', label: dict.sessions.filterDone, count: counts.done },
  ];

  return (
    <section
      className={`flex min-h-0 w-full flex-1 flex-col bg-surface ${hideOnMobile ? "max-lg:hidden" : ""}`}
      data-testid="sessions-master"
    >
      <div className="flex-none px-4 pt-4 pb-2">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-base font-bold m-0 min-w-0 truncate">{dict.sessions.title}</h2>
          <div className="ml-auto flex flex-none gap-2">
            <button
              type="button"
              className="ds-btn ds-btn-primary ds-btn-sm ds-btn-compact"
              onClick={() => setCapture('upload')}
              title={dict.sessions.upload}
              aria-label={dict.sessions.upload}
              data-testid="sessions-upload-button"
            >
              <Icon name="upload" size={13} />
              <span className="ds-btn-label">{dict.sessions.upload}</span>
            </button>
            <button
              type="button"
              className="ds-btn ds-btn-outline ds-btn-sm ds-btn-compact"
              onClick={() => setCapture('record')}
              title={dict.sessions.record}
              aria-label={dict.sessions.record}
              data-testid="sessions-record-button"
            >
              <Icon name="microphone" size={13} />
              <span className="ds-btn-label">{dict.sessions.record}</span>
            </button>
          </div>
        </div>
        <form
          ref={formRef}
          className="relative mb-2"
          method="get"
          action="/sessions"
          onSubmit={(event) => {
            event.preventDefault();
            applySearch(draft);
          }}
        >
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50">
            <Icon name="search" size={14} />
          </span>
          <input
            className="ds-input"
            style={{ paddingLeft: '2rem', paddingRight: '4.4rem' }}
            placeholder={dict.sessions.searchPlaceholder}
            aria-label={dict.sessions.searchPlaceholder}
            name="q"
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            data-testid="session-search"
          />
          {selectedId ? <input type="hidden" name="selected" value={selectedId} /> : null}
          <input type="hidden" name="tab" value="transcript" />
          <button
            type="submit"
            className="ds-btn ds-btn-ghost ds-btn-sm absolute right-1 top-1/2 -translate-y-1/2"
            data-testid="session-filter"
          >
            {dict.sessions.filter}
          </button>
        </form>
        <div className="flex items-center gap-1.5 text-xs flex-wrap text-fg-muted">
          <span className="ds-badge ds-badge-muted">{counts.all} {dict.nav.sessions}</span>
          <span className="ds-badge ds-badge-muted">{monthDurationLabel}</span>
        </div>
      </div>

      <div className="flex-none px-4 py-1.5">
        <div className="ds-seg ds-seg-stacked w-full" role="group" aria-label={dict.sessions.status}>
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filter === item.key}
              onClick={() => setFilter(item.key)}
              className="inline-flex items-center gap-1"
            >
              <span>{item.label}</span>
              <span>{item.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-0.5" data-testid="sessions-list">
        {visible.length === 0 ? (
          <p className="text-xs text-center py-10 m-0 text-fg-muted">{dict.sessions.empty}</p>
        ) : (
          visible.map((session) => (
            <Link
              key={session.id}
              href={`/sessions?${buildParams({ selected: session.id })}`}
              scroll={false}
              prefetch={false}
              className={`ds-list-card ${session.id === selectedId ? 'ds-selected' : ''}`}
              title={session.title}
              data-testid="session-item"
            >
              <span
                aria-hidden="true"
                className={`flex-none flex items-center justify-center rounded-lg mt-0.5 ${
                  session.id === selectedId ? 'bg-surface' : 'bg-surface-muted'
                } text-accent`}
                style={{ width: 30, height: 30 }}
              >
                <Icon name="recording" size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold truncate">{session.title}</div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-fg-muted">
                  <StatusBadge status={session.status} dict={dict} />
                  <span className="mono">{formatClock(session.durationMs)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{dateFmt.format(Date.parse(session.createdAt))}</span>
                </div>
              </div>
            </Link>
          ))
        )}
      </div>

      {/* Quick capture: the same upload/recorder surfaces as the dashboard,
          floating over the workspace so the session list and playback survive. */}
      <Modal
        open={capture === 'upload'}
        onDismiss={() => setCapture(null)}
        title={dict.quickCreate.uploadTitle}
        closeLabel={dict.quickCreate.close}
        testId="quick-upload-dialog"
      >
        <p className="page-description mt-0">{dict.quickCreate.uploadHint}</p>
        <UploadForm dict={dict} effectiveTranscription={transcriptionProvider} compact />
      </Modal>
      <Modal
        open={capture === 'record'}
        onDismiss={() => setCapture(null)}
        title={dict.quickCreate.recordTitle}
        closeLabel={dict.quickCreate.close}
        testId="quick-record-dialog"
      >
        <p className="page-description mt-0">{dict.quickCreate.recordHint}</p>
        <Recorder dict={dict} effectiveTranscription={transcriptionProvider} compact />
      </Modal>
    </section>
  );
}
