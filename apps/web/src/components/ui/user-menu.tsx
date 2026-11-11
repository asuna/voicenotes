'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { cn } from '@/lib/cn';

export interface SidebarUser {
  displayName: string;
  email: string;
  isSystemAdmin: boolean;
}

/**
 * Sidebar footer user card (shadcn NavUser pattern): avatar → dropdown with
 * identity header and sign-out. Rendered through a portal so it escapes the
 * sidebar's overflow-hidden; anchored to the button's viewport rect (opens
 * upward, and to the right of the icon when the rail is collapsed).
 */
export function UserMenu({
  dict,
  user,
  collapsed,
}: {
  dict: Dictionary;
  user: SidebarUser;
  collapsed: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function toggle() {
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) {
        const left = collapsed
          ? Math.min(rect.right + 8, window.innerWidth - 232)
          : Math.max(8, rect.left);
        setPos({ left, bottom: window.innerHeight - rect.top + 8 });
      }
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
    function onScrollOrResize() {
      setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  async function logout() {
    setPending(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      setOpen(false);
      router.replace('/login');
      router.refresh();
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
            aria-label={user.displayName}
            className="ds-card fixed z-[60] w-56 p-1.5"
            style={{ left: pos.left, bottom: pos.bottom }}
            data-testid="user-menu"
          >
            <div className="px-2 py-1.5">
              <div className="truncate text-sm font-semibold" title={user.displayName}>
                {user.displayName}
              </div>
              <div className="truncate text-xs text-fg-muted" title={user.email}>
                {user.email}
              </div>
            </div>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              role="menuitem"
              className="ds-sb-link w-full hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              style={{ color: 'inherit' }}
              onClick={() => void logout()}
              disabled={pending}
              data-testid="menu-signout"
            >
              <Icon name="logout" size={16} />
              <span>{dict.logout}</span>
            </button>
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
          collapsed ? 'justify-center px-0 md:w-full' : 'w-full',
        )}
        title={`${user.displayName} · ${user.email}`}
        data-testid="user-menu-button"
      >
        <span
          aria-hidden="true"
          className="flex-none flex items-center justify-center rounded-full text-xs font-bold bg-accent-soft text-accent"
          style={{ width: 30, height: 30 }}
        >
          {user.displayName.slice(0, 1).toUpperCase()}
        </span>
        {!collapsed ? (
          <>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate" data-testid="current-user">
                {user.displayName}
              </div>
              <div className="text-[10px] truncate text-fg-muted">{user.email}</div>
            </div>
            <Icon name="caretDown" size={14} className="flex-none opacity-60" />
          </>
        ) : null}
      </button>
      {menu}
    </>
  );
}
