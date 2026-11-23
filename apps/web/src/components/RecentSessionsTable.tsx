'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import { Progress } from '@/components/ui/progress';
import { StatusBadge } from '@/components/ui/badge';
import { SessionRowMenu } from '@/components/sessions/session-row-menu';
import { formatRelativeTime } from '@/lib/relative-time';
import type { Dictionary } from '@/lib/i18n';

export interface SessionRow {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  status: string;
  speakers: string[];
  tags: string[];
}

const LIVE_STATUSES = ['transcribing', 'generating_note', 'queued_transcription', 'queued_note'];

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

export interface WorkspaceOptionLite {
  id: string;
  name: string;
}

/**
 * The home session list: a Title / Created at table with the shared row menu
 * (quick export, copy, share, rename, move, delete) and optional bulk delete.
 *
 * It is deliberately narrow (two data columns) so it reads the same on a phone
 * as on a desktop: the created column folds into the title's meta line below
 * `sm` instead of forcing sideways scrolling.
 */
export function RecentSessionsTable({
  dict,
  locale,
  sessions,
  workspaces,
  currentWorkspaceId,
}: {
  dict: Dictionary;
  locale: string;
  sessions: SessionRow[];
  workspaces: WorkspaceOptionLite[];
  currentWorkspaceId: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [sortKey, setSortKey] = useState<'recent' | 'duration'>('recent');
  const [recentDesc, setRecentDesc] = useState(true);
  const [durationDesc, setDurationDesc] = useState(true);
  const [activeTag, setActiveTag] = useState<string | null>(null);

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

  const tagUniverse = useMemo(() => {
    const seen = new Set<string>();
    for (const session of sessions) {
      for (const tag of session.tags) seen.add(tag);
    }
    return [...seen].slice(0, 10);
  }, [sessions]);

  const rows = useMemo(() => {
    let list = sessions.filter((session) => !removedIds.has(session.id));
    if (activeTag) list = list.filter((session) => session.tags.includes(activeTag));
    if (sortKey === 'duration') {
      list = [...list].sort((a, b) => (durationDesc ? b.durationMs - a.durationMs : a.durationMs - b.durationMs));
    } else {
      list = [...list].sort((a, b) => {
        const delta = Date.parse(a.createdAt) - Date.parse(b.createdAt);
        return recentDesc ? -delta : delta;
      });
    }
    return list.slice(0, 6);
  }, [sessions, removedIds, activeTag, sortKey, recentDesc, durationDesc]);
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => (allSelected ? new Set() : new Set(rows.map((row) => row.id))));
  }

  function markRemoved(id: string) {
    setRemovedIds((prev) => new Set(prev).add(id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  async function deleteSelected() {
    if (selected.size === 0 || !window.confirm(dict.sessions.deleteConfirm)) return;
    const targets = [...selected];
    setRemovedIds((prev) => new Set([...prev, ...targets]));
    setBusy(true);
    let failed = false;
    try {
      for (const id of targets) {
        const response = await apiFetch(`/api/sessions/${id}/delete`, { method: 'POST' });
        if (!response.ok) failed = true;
      }
      if (failed) {
        setRemovedIds(new Set());
        showToast(dict.sessions.deleteFailed, 'error');
      } else {
        setSelected(new Set());
        showToast(dict.sessions.sessionDeleted);
      }
      router.refresh();
    } catch {
      setRemovedIds(new Set());
      showToast(dict.sessions.deleteFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      {selected.size > 0 ? (
        <div className="ds-card p-2.5 mb-2 flex items-center gap-2 text-xs" data-testid="sessions-bulkbar">
          <span className="font-medium">{dict.home.selectedN.replace('{n}', String(selected.size))}</span>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            disabled={busy}
            onClick={() => void deleteSelected()}
            data-testid="sessions-bulk-delete"
          >
            {dict.sessions.deleteSession}
          </button>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <div className="flex flex-wrap gap-1.5" data-testid="session-tag-filters">
          {tagUniverse.map((tag) => (
            <button
              key={tag}
              type="button"
              className="ds-tag-filter"
              aria-pressed={activeTag === tag}
              onClick={() => setActiveTag(activeTag === tag ? null : tag)}
              data-testid={`tag-filter-${tag}`}
            >
              {tag}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <button
            type="button"
            className="ds-th-sort"
            aria-pressed={sortKey === 'recent'}
            onClick={() => {
              setSortKey('recent');
              setRecentDesc(sortKey === 'recent' ? !recentDesc : true);
            }}
            data-testid="sort-recent"
          >
            {dict.sessions.createdAt}
            {sortKey === 'recent' ? (recentDesc ? ' ↓' : ' ↑') : ''}
          </button>
          <button
            type="button"
            className="ds-th-sort"
            aria-pressed={sortKey === 'duration'}
            onClick={() => {
              setSortKey('duration');
              setDurationDesc(sortKey === 'duration' ? !durationDesc : true);
            }}
            data-testid="sort-duration"
          >
            {dict.sessions.duration}
            {sortKey === 'duration' ? (durationDesc ? ' ↓' : ' ↑') : ''}
          </button>
        </div>
      </div>

      <div className="ds-card overflow-x-auto" data-testid="recent-sessions">
        <table className="ds-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  aria-label={dict.home.selectAll}
                  checked={allSelected}
                  onChange={toggleAll}
                  data-testid="sessions-select-all"
                />
              </th>
              <th>{dict.sessions.title}</th>
              <th className="hidden sm:table-cell" style={{ width: 120 }}>
                {dict.sessions.createdAt}
              </th>
              <th style={{ width: 44 }}>
                <span className="sr-only">{dict.sessions.more}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-xs text-fg-muted" data-testid="recent-sessions-empty">
                  {dict.home.noMatchForFilter}
                </td>
              </tr>
            ) : null}
            {rows.map((session) => {
              const live = LIVE_STATUSES.includes(session.status);
              return (
                <tr key={session.id} data-testid={`session-card-${session.id}`}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={dict.home.selectRow.replace('{title}', session.title)}
                      checked={selected.has(session.id)}
                      onChange={() => toggleRow(session.id)}
                      data-testid={`session-check-${session.id}`}
                    />
                  </td>
                  <td>
                    <div className="min-w-0">
                      <a
                        className="ds-row-link block truncate text-sm"
                        href={`/sessions?selected=${session.id}`}
                        title={session.title}
                      >
                        {session.title}
                      </a>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-fg-muted">
                        <StatusBadge status={session.status} dict={dict} />
                        <span className="mono">{formatClock(session.durationMs)}</span>
                        <span className="sm:hidden">{formatRelativeTime(session.createdAt, locale)}</span>
                        {session.tags.slice(0, 3).map((tag) => (
                          <span key={tag} className="ds-badge ds-badge-muted !px-1.5 !text-[0.62rem]">
                            {tag}
                          </span>
                        ))}
                      </div>
                      {live ? <Progress className="mt-1.5" /> : null}
                    </div>
                  </td>
                  <td
                    className="hidden sm:table-cell whitespace-nowrap text-xs text-fg-muted"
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
                      onRemoved={markRemoved}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
