'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { Progress } from '@/components/ui/progress';
import { StatusBadge } from '@/components/ui/badge';
import { Icon } from '@/components/Icon';
import { SessionSharePopover } from '@/components/SessionSharePopover';
import { ConfirmPopover } from '@/components/ui/confirm-popover';
import { useNarrowViewport } from '@/lib/use-narrow-viewport';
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

/**
 * Recent sessions table (home dashboard): checkbox multi-select with bulk
 * delete, speaker avatars, live progress, per-row ⋯ menu (open / delete).
 */
export interface WorkspaceOptionLite {
  id: string;
  name: string;
  kind: string;
}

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
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [pos, setPos] = useState<{ right: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<'recent' | 'duration'>('recent');
  const [recentDesc, setRecentDesc] = useState(true);
  const [durationDesc, setDurationDesc] = useState(true);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  // Below lg the seven-column table would need sideways scrolling, so the same
  // rows render as stacked cards instead (one branch, never both, so row
  // testids and the portal menu stay unique).
  const narrow = useNarrowViewport(1023);
  const menuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!menuFor) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Element;
      // The confirm popover is portalled outside this menu: interacting with it
      // must not dismiss the menu that owns the trigger.
      if (
        menuRef.current?.contains(target) ||
        target.closest(`[data-row-menu="${menuFor}"]`) ||
        target.closest('[data-radix-popper-content-wrapper]')
      ) {
        return;
      }
      setMenuFor(null);
    }
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [menuFor]);

  function openMenu(event: React.MouseEvent, id: string) {
    const rect = event.currentTarget.getBoundingClientRect();
    setPos({ right: window.innerWidth - rect.right, top: rect.bottom + 6 });
    setMenuFor((prev) => (prev === id ? null : id));
  }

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

  async function deleteOne(id: string) {
    setMenuFor(null);
    // Optimistic: hide the row immediately, roll back if the API refuses.
    setRemovedIds((prev) => new Set(prev).add(id));
    setBusy(true);
    try {
      const response = await apiFetch(`/api/sessions/${id}/delete`, { method: 'POST' });
      if (!response.ok) {
        setRemovedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        showToast(dict.sessions.deleteFailed, 'error');
        return;
      }
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showToast(dict.sessions.sessionDeleted);
      router.refresh();
    } catch {
      setRemovedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showToast(dict.sessions.deleteFailed, 'error');
    } finally {
      setBusy(false);
    }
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

  async function moveOne(sessionId: string, workspaceId: string) {
    setBusy(true);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/move`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetWorkspaceId: workspaceId }),
      });
      if (!response.ok) {
        showToast(dict.sessions.moveFailed, 'error');
        return;
      }
      setRemovedIds((current) => new Set(current).add(sessionId));
      const name = workspaces.find((workspace) => workspace.id === workspaceId)?.name ?? '';
      showToast(dict.sessions.movedToWorkspace.replace('{name}', name));
      setMenuFor(null);
      setMoveFor(null);
    } finally {
      setBusy(false);
    }
  }

  const rowMenu = (sessionId: string) =>
    createPortal(
      <div
        ref={menuRef}
        role="menu"
        className="ds-card fixed z-[60] w-44 p-1.5"
        style={{ right: pos?.right, top: pos?.top }}
        data-testid="session-row-menu"
      >
        <a
          role="menuitem"
          className="ds-sb-link w-full"
          style={{ color: 'inherit' }}
          href={`/sessions?selected=${sessionId}`}
        >
          <Icon name="forward" size={14} />
          <span>{dict.sessions.open}</span>
        </a>
        {workspaces.length > 1 ? (
          moveFor === sessionId ? (
            <div role="group" data-testid="menu-move-list">
              <button
                type="button"
                role="menuitem"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setMoveFor(null)}
              >
                <Icon name="back" size={14} />
                <span>{dict.sessions.moveBack}</span>
              </button>
              {workspaces
                .filter((workspace) => workspace.id !== currentWorkspaceId)
                .map((workspace) => (
                  <button
                    key={workspace.id}
                    type="button"
                    role="menuitem"
                    className="ds-sb-link w-full"
                    style={{ color: 'inherit' }}
                    disabled={busy}
                    onClick={() => void moveOne(sessionId, workspace.id)}
                    data-testid={`menu-move-target-${workspace.id}`}
                  >
                    <Icon name="home" size={14} />
                    <span>{workspace.name}</span>
                  </button>
                ))}
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="ds-sb-link w-full"
              style={{ color: 'inherit' }}
              onClick={() => setMoveFor(sessionId)}
              data-testid="menu-move"
            >
              <Icon name="home" size={14} />
              <span>{dict.sessions.moveToWorkspace}</span>
            </button>
          )
        ) : null}
        <ConfirmPopover
          testId="menu-delete"
          title={dict.sessions.deleteSession}
          description={dict.sessions.deleteConfirm}
          confirmLabel={dict.sessions.deleteConfirmAction}
          cancelLabel={dict.transcriptEdit.cancel}
          onConfirm={() => deleteOne(sessionId)}
          trigger={
            <button
              type="button"
              role="menuitem"
              className="ds-sb-link w-full hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              style={{ color: 'inherit' }}
              disabled={busy}
              data-testid="menu-delete"
            >
              <Icon name="logout" size={14} />
              <span>{dict.sessions.deleteSession}</span>
            </button>
          }
        />
      </div>,
      document.body,
    );

  return (
    <div className="relative">
      {selected.size > 0 ? (
        <div
          className="ds-card p-2.5 mb-2 flex items-center gap-2 text-xs"
          data-testid="sessions-bulkbar"
        >
          <span className="font-medium">
            {dict.home.selectedN.replace('{n}', String(selected.size))}
          </span>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            disabled={busy}
            onClick={() => void deleteSelected()}
            data-testid="sessions-bulk-delete"
          >
            {dict.home.deleteSelected}
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ml-auto"
            aria-label={dict.transcriptEdit.cancel}
            onClick={() => setSelected(new Set())}
          >
            ✕
          </button>
        </div>
      ) : null}
      {tagUniverse.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 mb-2" data-testid="session-tag-filters">
          {tagUniverse.map((tag) => (
            <button
              key={tag}
              type="button"
              className="ds-tag-filter"
              aria-pressed={activeTag === tag}
              onClick={() => setActiveTag(activeTag === tag ? null : tag)}
              data-testid={`tag-filter-${tag}`}
            >
              #{tag}
            </button>
          ))}
        </div>
      ) : null}
      {narrow === null ? null : narrow ? (
        <div className="flex flex-col gap-2" data-testid="recent-sessions-cards">
          <div className="ds-seg w-full">
            <button
              type="button"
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
          {rows.length === 0 ? (
            <div className="ds-card p-6 text-center text-xs text-fg-muted" data-testid="recent-sessions-empty">
              {dict.home.noMatchForFilter}
            </div>
          ) : null}
          {rows.map((session) => {
            const live = LIVE_STATUSES.includes(session.status);
            return (
              <div key={session.id} className="ds-card p-3 flex items-start gap-2.5" data-testid={`session-card-${session.id}`}>
                <input
                  type="checkbox"
                  className="mt-1 flex-none"
                  aria-label={dict.home.selectRow.replace('{title}', session.title)}
                  checked={selected.has(session.id)}
                  onChange={() => toggleRow(session.id)}
                  data-testid={`session-check-${session.id}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <a
                      className="min-w-0 flex-1 truncate text-sm font-semibold hover:text-accent"
                      href={`/sessions?selected=${session.id}`}
                      title={session.title}
                    >
                      {session.title}
                    </a>
                    <span className="mono flex-none text-[11px] text-fg-muted">
                      {formatClock(session.durationMs)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
                    <StatusBadge status={session.status} dict={dict} />
                    <span>{dateFmt.format(Date.parse(session.createdAt))}</span>
                  </div>
                  {session.tags.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {session.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="ds-badge ds-badge-muted !text-[0.62rem] !px-1.5">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {live ? <Progress className="mt-2" /> : null}
                </div>
                <div className="flex flex-none items-center gap-0.5">
                  <SessionSharePopover dict={dict} sessionId={session.id} />
                  <button
                    type="button"
                    className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                    aria-label={dict.sessions.more}
                    aria-haspopup="menu"
                    aria-expanded={menuFor === session.id}
                    onClick={(event) => openMenu(event, session.id)}
                    data-row-menu={session.id}
                    data-testid={`session-row-menu-${session.id}`}
                  >
                    ⋮
                  </button>
                </div>
                {menuFor === session.id ? rowMenu(session.id) : null}
              </div>
            );
          })}
        </div>
      ) : (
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
              <th className="hidden lg:table-cell" style={{ width: 130 }}>
                {dict.sessions.speakers}
              </th>
              <th style={{ width: 130 }}>{dict.sessions.status}</th>
              <th style={{ width: 80 }}>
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
              </th>
              <th className="hidden lg:table-cell" style={{ width: 110 }}>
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
              </th>
              <th style={{ width: 70 }}>
                <span className="sr-only">{dict.sessions.quickShare}</span>
              </th>
              </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-xs text-fg-muted" data-testid="recent-sessions-empty">
                  {dict.home.noMatchForFilter}
                </td>
              </tr>
            ) : null}
            {rows.map((session) => {
              const live = LIVE_STATUSES.includes(session.status);
              return (
                <tr key={session.id}>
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
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className="flex-none flex items-center justify-center rounded-lg bg-accent-soft text-accent"
                        style={{ width: 30, height: 30 }}
                      >
                        <Icon name="recording" size={15} />
                      </span>
                      <div className="min-w-0">
                        <a
                          className="block text-sm font-semibold truncate transition-colors hover:text-accent"
                          href={`/sessions?selected=${session.id}`}
                          title={session.title}
                        >
                          {session.title}
                        </a>
                        {session.tags.length > 0 ? (
                          <div className="flex gap-1 mt-0.5 flex-wrap">
                            {session.tags.slice(0, 3).map((tag) => (
                              <span key={tag} className="ds-badge ds-badge-muted !text-[0.62rem] !px-1.5">
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="hidden lg:table-cell">
                    <AvatarStack names={session.speakers} />
                  </td>
                  <td>
                    <StatusBadge status={session.status} dict={dict} />
                    {live ? <Progress className="mt-2" /> : null}
                  </td>
                  <td className="mono text-xs">{formatClock(session.durationMs)}</td>
                  <td className="hidden lg:table-cell text-xs text-fg-muted">
                    {dateFmt.format(Date.parse(session.createdAt))}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <SessionSharePopover dict={dict} sessionId={session.id} />
                      <button
                        type="button"
                        className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                        aria-label={dict.sessions.more}
                        aria-haspopup="menu"
                        aria-expanded={menuFor === session.id}
                        onClick={(event) => openMenu(event, session.id)}
                        data-row-menu={session.id}
                        data-testid={`session-row-menu-${session.id}`}
                      >
                        ⋮
                      </button>
                    </div>
                    {menuFor === session.id ? rowMenu(session.id) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
