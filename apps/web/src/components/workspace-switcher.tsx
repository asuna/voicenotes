'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { apiFetch, writeWorkspaceCookie } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { cn } from '@/lib/cn';

export interface WorkspaceOption {
  id: string;
  name: string;
  kind: 'personal' | 'team';
  role: string;
  memberCount?: number;
}

/**
 * Sidebar workspace switcher (same portal-dropdown pattern as UserMenu, but
 * anchored to open downward from the top of the rail). Switching writes the
 * vn_ws cookie — read by both the SSR fetch layer and browser apiFetch — and
 * refreshes the server components. Creating a workspace switches to it.
 */
export function WorkspaceSwitcher({
  dict,
  workspaces,
  activeWorkspace,
  collapsed,
  onWorkspaceChanged,
  testId,
}: {
  dict: Dictionary;
  workspaces: WorkspaceOption[];
  activeWorkspace: WorkspaceOption;
  collapsed: boolean;
  /** Called after the active workspace changed — used by the mobile drawer to close itself. */
  onWorkspaceChanged?: () => void;
  /** Override for the button's data-testid (dedupes when two switchers exist). */
  testId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function toggle() {
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) {
        const left = collapsed
          ? Math.min(rect.right + 8, window.innerWidth - 248)
          : Math.max(8, rect.left);
        setPos({ left, top: rect.bottom + 8 });
      }
      setCreating(false);
      setError(false);
    }
    setOpen((prev) => !prev);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function switchTo(workspace: WorkspaceOption) {
    if (workspace.id === activeWorkspace.id) {
      setOpen(false);
      return;
    }
    writeWorkspaceCookie(workspace.id);
    setOpen(false);
    onWorkspaceChanged?.();
    router.refresh();
  }

  async function createWorkspace(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || pending) return;
    setPending(true);
    setError(false);
    try {
      const response = await apiFetch('/api/workspaces', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!response.ok) {
        setError(true);
        return;
      }
      const payload = (await response.json()) as { id: string };
      writeWorkspaceCookie(payload.id);
      setOpen(false);
      setCreating(false);
      setName('');
      onWorkspaceChanged?.();
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  const menu =
    pos && open
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={dict.workspaces.switcherLabel}
            className="ds-card fixed z-[60] w-60 p-1.5"
            style={{ left: pos.left, top: pos.top }}
            data-testid="workspace-menu"
          >
            <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-fg-muted">
              {dict.workspaces.switcherLabel}
            </div>
            {workspaces.map((workspace) => {
              const active = workspace.id === activeWorkspace.id;
              return (
                <button
                  key={workspace.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={cn(
                    'ds-sb-link w-full',
                    active && 'bg-[var(--surface-muted)] font-semibold',
                  )}
                  style={{ color: 'inherit' }}
                  onClick={() => switchTo(workspace)}
                  data-testid={`workspace-option-${workspace.id}`}
                  data-active={active ? 'true' : undefined}
                >
                  <span
                    aria-hidden="true"
                    className="flex-none flex items-center justify-center rounded-md text-[10px] font-bold bg-surface-muted"
                    style={{ width: 22, height: 22 }}
                  >
                    {workspace.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold truncate">{workspace.name}</span>
                    <span className="block text-[10px] text-fg-muted truncate">
                      {workspace.kind === 'personal'
                        ? dict.workspaces.personalBadge
                        : `${dict.workspaces.teamBadge} · ${dict.workspaces.memberCount.replace('{n}', String(workspace.memberCount ?? 1))}`}
                    </span>
                  </span>
                  {active ? <Icon name="check" size={14} className="flex-none" /> : null}
                </button>
              );
            })}
            <div className="my-1 border-t border-border" />
            {creating ? (
              <form className="p-1" onSubmit={createWorkspace}>
                <input
                  type="text"
                  className="ds-input w-full text-xs"
                  placeholder={dict.workspaces.createNamePlaceholder}
                  aria-label={dict.workspaces.createTitle}
                  value={name}
                  maxLength={80}
                  autoFocus
                  onChange={(event) => setName(event.target.value)}
                  data-testid="workspace-create-name"
                />
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="submit"
                    className="ds-btn ds-btn-primary ds-btn-sm flex-1"
                    disabled={pending || !name.trim()}
                    data-testid="workspace-create-submit"
                  >
                    {pending ? dict.workspaces.creating : dict.workspaces.createSubmit}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn-ghost ds-btn-sm"
                    onClick={() => setCreating(false)}
                  >
                    <span aria-hidden="true" className="text-sm leading-none">✕</span>
                  </button>
                </div>
                {error ? (
                  <p className="mt-1 text-[10px] text-[var(--danger)]" role="alert">
                    {dict.workspaces.createFailed}
                  </p>
                ) : null}
              </form>
            ) : (
              <button
                type="button"
                role="menuitem"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setCreating(true)}
                data-testid="workspace-create-toggle"
              >
                <Icon name="plus" size={15} />
                <span>{dict.workspaces.createTitle}</span>
              </button>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          'flex min-w-0 items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-muted)]',
          collapsed ? 'justify-center px-0' : 'w-full',
        )}
        title={activeWorkspace.name}
        data-testid={testId ?? 'workspace-switcher-button'}
      >
        <span
          aria-hidden="true"
          className="flex-none flex items-center justify-center rounded-md text-xs font-bold bg-surface-muted"
          style={{ width: 26, height: 26 }}
        >
          {activeWorkspace.name.slice(0, 1).toUpperCase()}
        </span>
        {!collapsed ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] leading-none text-fg-muted">
                {dict.workspaces.switcherLabel}
              </span>
              <span className="block text-xs font-semibold truncate">{activeWorkspace.name}</span>
            </span>
            <Icon name="caretDown" size={14} className="flex-none opacity-60" />
          </>
        ) : null}
      </button>
      {menu}
    </>
  );
}
