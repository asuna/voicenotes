'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { StatusBadge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { UploadForm } from '@/components/UploadForm';
import { Recorder } from '@/components/Recorder';
import { SessionRowMenu } from '@/components/sessions/session-row-menu';
import { formatRelativeTime } from '@/lib/relative-time';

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
  workspaces = [],
  currentWorkspaceId = '',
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
  /** Row menu targets for "move to workspace". */
  workspaces?: Array<{ id: string; name: string }>;
  currentWorkspaceId?: string;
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
      {/* Quick capture lives in the sidebar itself: the buttons expand a
          shadcn Collapsible panel that floats over the session list (the
          dashboard capture cards do the same), so nothing below shifts. */}
      <Collapsible
        open={capture !== null}
        onOpenChange={(open) => {
          if (!open) setCapture(null);
        }}
        asChild
      >
        <div
          className="relative flex-none px-4 pt-4 pb-2"
          onKeyDown={(event) => {
            // Escape closes the panel unless a portalled popover inside it owns
            // the key (focus inside popper content means the popover closes).
            if (
              event.key === 'Escape' &&
              capture !== null &&
              !(event.target as HTMLElement).closest('[data-radix-popper-content-wrapper]')
            ) {
              setCapture(null);
            }
          }}
        >
          <div className="flex items-center gap-2 mb-3">
            <h2 className="text-base font-bold m-0 min-w-0 truncate">{dict.sessions.title}</h2>
            <div className="ml-auto flex flex-none gap-2">
              <button
                type="button"
                className="ds-btn ds-btn-primary ds-btn-sm ds-btn-compact"
                onClick={() => setCapture(capture === 'upload' ? null : 'upload')}
                title={dict.sessions.upload}
                aria-label={dict.sessions.upload}
                aria-expanded={capture === 'upload'}
                aria-controls="sessions-capture-panel"
                data-testid="sessions-upload-button"
              >
                <Icon name="upload" size={13} />
                <span className="ds-btn-label">{dict.sessions.upload}</span>
              </button>
              <button
                type="button"
                className="ds-btn ds-btn-outline ds-btn-sm ds-btn-compact"
                onClick={() => setCapture(capture === 'record' ? null : 'record')}
                title={dict.sessions.record}
                aria-label={dict.sessions.record}
                aria-expanded={capture === 'record'}
                aria-controls="sessions-capture-panel"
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

          {/* forceMount keeps both capture forms mounted while the panel is
              closed, so an upload already in flight keeps streaming in the
              background (it announces itself with a toast when it finishes). */}
          <CollapsibleContent
            forceMount
            id="sessions-capture-panel"
            // No height animation here: the panel is force-mounted so uploads
            // keep running while it is closed (hidden via data-state), and a
            // frozen animation height would clip content added mid-upload.
            className="sessions-capture-pop"
            data-testid="sessions-capture-panel"
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="text-sm font-semibold min-w-0 truncate flex-1">
                {capture === 'record' ? dict.quickCreate.recordTitle : dict.quickCreate.uploadTitle}
              </span>
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                onClick={() => setCapture(null)}
                aria-label={dict.quickCreate.close}
                title={dict.quickCreate.close}
                data-testid="sessions-capture-close"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div hidden={capture !== 'record'}>
              <Recorder dict={dict} effectiveTranscription={transcriptionProvider} compact />
            </div>
            <div hidden={capture !== 'upload'}>
              <UploadForm
                dict={dict}
                effectiveTranscription={transcriptionProvider}
                compact
                stayOnPage
                // The upload runs in the background; collapse once it lands.
                onUploaded={() => setCapture(null)}
              />
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>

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

      {/* Title / Created at, like the reference list: the created column folds
          into the title's meta line on narrow panes instead of scrolling. */}
      <div className="flex-1 overflow-y-auto" data-testid="sessions-list">
        {visible.length === 0 ? (
          <p className="text-xs text-center py-10 m-0 text-fg-muted">{dict.sessions.empty}</p>
        ) : (
          <table className="ds-table">
            <thead>
              <tr>
                <th>{dict.sessions.title}</th>
                <th className="hidden sm:table-cell" style={{ width: 92 }}>
                  {dict.sessions.createdAt}
                </th>
                <th style={{ width: 40 }}>
                  <span className="sr-only">{dict.sessions.more}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((session) => (
                <tr key={session.id} className={session.id === selectedId ? 'is-selected' : undefined}>
                  <td>
                    <Link
                      href={`/sessions?${buildParams({ selected: session.id })}`}
                      scroll={false}
                      prefetch={false}
                      className="block min-w-0"
                      title={session.title}
                      data-testid="session-item"
                    >
                      <span className="ds-row-link block truncate text-[13px]">{session.title}</span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-fg-muted">
                        <StatusBadge status={session.status} dict={dict} />
                        <span className="mono">{formatClock(session.durationMs)}</span>
                        <span className="sm:hidden">{formatRelativeTime(session.createdAt, locale)}</span>
                      </span>
                    </Link>
                  </td>
                  <td
                    className="hidden sm:table-cell whitespace-nowrap text-[11px] text-fg-muted"
                    title={dateFmt.format(Date.parse(session.createdAt))}
                  >
                    {formatRelativeTime(session.createdAt, locale)}
                  </td>
                  <td className="text-right">
                    <SessionRowMenu
                      dict={dict}
                      sessionId={session.id}
                      sessionTitle={session.title}
                      workspaces={workspaces}
                      currentWorkspaceId={currentWorkspaceId}
                      onRemoved={(id) => {
                        if (id === selectedId) {
                          router.replace(`/sessions?${buildParams({ selected: null })}`, { scroll: false });
                        }
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

    </section>
  );
}
