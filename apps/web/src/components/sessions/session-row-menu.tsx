'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import { Icon } from '@/components/Icon';
import { ConfirmPopover } from '@/components/ui/confirm-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SessionSharePopover } from '@/components/SessionSharePopover';
import type { Dictionary } from '@/lib/i18n';

export interface RowMenuWorkspace {
  id: string;
  name: string;
}

const EXPORT_FORMATS = ['md', 'pdf', 'docx', 'html', 'json'] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** `md` is the note itself; the rest are language-neutral file types. */
function exportLabel(format: ExportFormat, dict: Dictionary): string {
  if (format === 'md') return dict.sessions.exportText;
  return format.toUpperCase();
}

function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // Fall through to the ASCII form below.
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1] ?? null;
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * The one row menu for every session list: quick export (Downloads the saved
 * note, or the whole record as JSON), copy the note to the clipboard, share,
 * rename, move to another workspace and delete.
 *
 * It renders through a portal because lists scroll: an absolutely positioned
 * menu would be clipped by the pane's `overflow`. Panels swap in place (export
 * formats, workspace targets) instead of flying out, which also works on touch.
 */
export function SessionRowMenu({
  dict,
  sessionId,
  sessionTitle,
  workspaces = [],
  currentWorkspaceId = '',
  onRemoved,
}: {
  dict: Dictionary;
  sessionId: string;
  sessionTitle: string;
  workspaces?: RowMenuWorkspace[];
  currentWorkspaceId?: string;
  /** Called after the row is deleted or moved away from this workspace. */
  onRemoved?: (sessionId: string) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<'root' | 'export' | 'move'>('root');
  const [pos, setPos] = useState<{ right: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(sessionTitle);
  const menuRef = useRef<HTMLDivElement>(null);

  // A renamed session must not keep the stale title in an open editor.
  useEffect(() => {
    setTitle(sessionTitle);
  }, [sessionTitle]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Element;
      // Radix portals (share, rename, delete confirmation) sit outside the
      // menu: interacting with them must not close the menu that owns them.
      if (
        menuRef.current?.contains(target) ||
        target.closest(`[data-row-menu="${sessionId}"]`) ||
        target.closest('[data-radix-popper-content-wrapper]')
      ) {
        return;
      }
      setOpen(false);
    }
    function onEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onEscape);
    };
  }, [open, sessionId]);

  function toggle(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setPos({ right: window.innerWidth - rect.right, top: rect.bottom + 6 });
    setPanel('root');
    setOpen((value) => !value);
  }

  function close() {
    setOpen(false);
    setPanel('root');
  }

  async function download(format: ExportFormat): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      // The download rides the session cookie: this is a fetch + object URL, not
      // a navigation, so a 404 can become a toast instead of a dead page.
      const path =
        format === 'json'
          ? `/api/sessions/${sessionId}/export/session.json`
          : `/api/sessions/${sessionId}/export?format=${format}&content=note`;
      const response = await apiFetch(path);
      if (!response.ok) {
        showToast(dict.sessions.exportFailed, 'error');
        return;
      }
      const blob = await response.blob();
      saveBlob(blob, fileNameFromDisposition(response.headers.get('content-disposition')) ?? `${sessionTitle}.${format}`);
      close();
    } catch {
      showToast(dict.sessions.exportFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function copyToClipboard(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      // The note is the thing people paste; a session without a saved note falls
      // back to the transcript rather than copying nothing.
      let text: string | null = null;
      for (const path of [
        `/api/sessions/${sessionId}/export?format=md&content=note`,
        `/api/sessions/${sessionId}/export?format=txt&content=transcript`,
      ]) {
        const response = await apiFetch(path);
        if (response.ok) {
          text = await response.text();
          break;
        }
      }
      if (text === null) {
        showToast(dict.sessions.copyFailed, 'error');
        return;
      }
      await navigator.clipboard.writeText(text);
      showToast(dict.sessions.copied);
      close();
    } catch {
      showToast(dict.sessions.copyFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function rename(): Promise<void> {
    const next = title.trim();
    if (!next || busy) return;
    setBusy(true);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: next }),
      });
      if (!response.ok) {
        showToast(dict.sessions.titleSaveFailed, 'error');
        return;
      }
      showToast(dict.sessions.titleSaved);
      close();
      router.refresh();
    } catch {
      showToast(dict.sessions.titleSaveFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    const response = await apiFetch(`/api/sessions/${sessionId}/delete`, { method: 'POST' });
    if (!response.ok) {
      showToast(dict.sessions.deleteFailed, 'error');
      return;
    }
    showToast(dict.sessions.sessionDeleted);
    close();
    onRemoved?.(sessionId);
    router.refresh();
  }

  async function move(targetWorkspaceId: string): Promise<void> {
    setBusy(true);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/move`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetWorkspaceId }),
      });
      if (!response.ok) {
        showToast(dict.sessions.moveFailed, 'error');
        return;
      }
      const name = workspaces.find((workspace) => workspace.id === targetWorkspaceId)?.name ?? '';
      showToast(dict.sessions.movedToWorkspace.replace('{name}', name));
      close();
      onRemoved?.(sessionId);
      router.refresh();
    } catch {
      showToast(dict.sessions.moveFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  const itemClass = 'ds-sb-link w-full';
  const itemStyle = { color: 'inherit' } as const;

  return (
    <>
      <button
        type="button"
        className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
        aria-label={dict.sessions.more}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        data-row-menu={sessionId}
        data-testid={`session-row-menu-${sessionId}`}
      >
        ⋮
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={dict.sessions.more}
              className="ds-card fixed z-[60] w-48 p-1.5"
              style={{ right: pos.right, top: pos.top }}
              data-testid="session-row-menu"
            >
              {panel === 'export' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    style={itemStyle}
                    onClick={() => setPanel('root')}
                  >
                    <Icon name="back" size={14} />
                    <span>{dict.sessions.quickExport}</span>
                  </button>
                  {EXPORT_FORMATS.map((format) => (
                    <button
                      key={format}
                      type="button"
                      role="menuitem"
                      className={itemClass}
                      style={itemStyle}
                      disabled={busy}
                      onClick={() => void download(format)}
                      data-testid={`menu-export-${format}`}
                    >
                      <Icon name="download" size={14} />
                      <span>{exportLabel(format, dict)}</span>
                    </button>
                  ))}
                </>
              ) : panel === 'move' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    style={itemStyle}
                    onClick={() => setPanel('root')}
                  >
                    <Icon name="back" size={14} />
                    <span>{dict.sessions.moveToWorkspace}</span>
                  </button>
                  {workspaces
                    .filter((workspace) => workspace.id !== currentWorkspaceId)
                    .map((workspace) => (
                      <button
                        key={workspace.id}
                        type="button"
                        role="menuitem"
                        className={itemClass}
                        style={itemStyle}
                        disabled={busy}
                        onClick={() => void move(workspace.id)}
                        data-testid={`menu-move-target-${workspace.id}`}
                      >
                        <Icon name="home" size={14} />
                        <span>{workspace.name}</span>
                      </button>
                    ))}
                </>
              ) : (
                <>
                  <Link
                    role="menuitem"
                    className={itemClass}
                    style={itemStyle}
                    href={`/sessions?selected=${sessionId}`}
                    data-testid="menu-open"
                  >
                    <Icon name="forward" size={14} />
                    <span>{dict.sessions.open}</span>
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    style={itemStyle}
                    onClick={() => setPanel('export')}
                    data-testid="menu-quick-export"
                  >
                    <Icon name="download" size={14} />
                    <span className="flex-1 text-left">{dict.sessions.quickExport}</span>
                    <Icon name="forward" size={12} />
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    style={itemStyle}
                    disabled={busy}
                    onClick={() => void copyToClipboard()}
                    data-testid="menu-copy"
                  >
                    <Icon name="copy" size={14} />
                    <span>{dict.sessions.copyToClipboard}</span>
                  </button>
                  <SessionSharePopover
                    dict={dict}
                    sessionId={sessionId}
                    trigger={
                      <button
                        type="button"
                        role="menuitem"
                        className={itemClass}
                        style={itemStyle}
                        data-testid="menu-share"
                      >
                        <Icon name="share" size={14} />
                        <span>{dict.sessions.share}</span>
                      </button>
                    }
                  />
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        role="menuitem"
                        className={itemClass}
                        style={itemStyle}
                        data-testid="menu-rename"
                      >
                        <Icon name="edit" size={14} />
                        <span>{dict.sessions.editTitle}</span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-64">
                      <form
                        className="flex flex-col gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void rename();
                        }}
                      >
                        <label className="text-xs font-semibold" htmlFor={`rename-${sessionId}`}>
                          {dict.sessions.editTitle}
                        </label>
                        <input
                          id={`rename-${sessionId}`}
                          className="ds-input text-sm"
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          maxLength={180}
                          required
                          autoFocus
                          data-testid="menu-rename-input"
                        />
                        <button
                          type="submit"
                          className="ds-btn ds-btn-primary ds-btn-sm self-end"
                          disabled={busy || title.trim().length === 0}
                          data-testid="menu-rename-save"
                        >
                          {dict.sessions.saveTitle}
                        </button>
                      </form>
                    </PopoverContent>
                  </Popover>
                  {workspaces.length > 1 ? (
                    <button
                      type="button"
                      role="menuitem"
                      className={itemClass}
                      style={itemStyle}
                      onClick={() => setPanel('move')}
                      data-testid="menu-move"
                    >
                      <Icon name="home" size={14} />
                      <span className="flex-1 text-left">{dict.sessions.moveToWorkspace}</span>
                      <Icon name="forward" size={12} />
                    </button>
                  ) : null}
                  <ConfirmPopover
                    testId="menu-delete"
                    title={dict.sessions.deleteSession}
                    description={dict.sessions.deleteConfirm}
                    confirmLabel={dict.sessions.deleteConfirmAction}
                    cancelLabel={dict.transcriptEdit.cancel}
                    onConfirm={remove}
                    trigger={
                      <button
                        type="button"
                        role="menuitem"
                        className="ds-sb-link w-full"
                        style={itemStyle}
                        disabled={busy}
                        data-testid="menu-delete"
                      >
                        <Icon name="delete" size={14} />
                        <span>{dict.sessions.deleteSession}</span>
                      </button>
                    }
                  />
                </>
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
