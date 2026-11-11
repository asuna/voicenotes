'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { LogoutButton } from '@/components/ShellControls';
import { useSidebar } from '@/components/sidebar-context';

const STORAGE_KEY = 'vn-sidebar-collapsed';
const WIDE = 232;
const NARROW = 64;

/**
 * Workspace sidebar.
 * - ≥md: static vertical rail; collapses 232px ↔ 64px (width animates via the
 *   --sb-w variable; the preference persists in localStorage).
 * - <md: overlay drawer that slides in from the left on top of the page,
 *   opened via SidebarTrigger, closed by backdrop tap, Escape, or navigation.
 */
export function AppSidebar({
  dict,
  user,
  workspaceName,
}: {
  dict: Dictionary;
  user: { displayName: string; email: string; isSystemAdmin: boolean };
  workspaceName: string;
}) {
  const pathname = usePathname();
  const { mobileOpen, setMobileOpen } = useSidebar();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      /* storage unavailable (private mode) — stay expanded */
    }
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, setMobileOpen]);

  function toggle() {
    setCollapsed((prev) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, prev ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !prev;
    });
  }

  const nav = [
    { href: '/home', label: dict.nav.home, icon: 'home' as const, active: pathname.startsWith('/home') },
    { href: '/sessions', label: dict.nav.sessions, icon: 'recording' as const, active: pathname.startsWith('/sessions') },
    { href: '/settings', label: dict.nav.settings, icon: 'settings' as const, active: pathname.startsWith('/settings') },
  ];

  return (
    <>
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
          data-testid="sidebar-backdrop"
        />
      ) : null}
      <aside
        className={`ds-sb flex flex-col overflow-hidden border-border bg-surface px-3 py-3 md:static md:z-auto md:h-dvh md:w-[var(--sb-w)] md:translate-x-0 md:visible md:border-r md:px-2.5 ${
          mobileOpen
            ? 'max-md:translate-x-0 max-md:visible max-md:shadow-2xl'
            : 'max-md:invisible max-md:-translate-x-full'
        } max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[min(78vw,290px)] max-md:border-r max-md:transition-all max-md:duration-300`}
        data-testid="app-sidebar"
        aria-label={dict.appName}
        style={{ ['--sb-w' as string]: `${collapsed ? NARROW : WIDE}px` }}
      >
        <Link href="/home" className="flex items-center gap-2.5 px-1.5 pb-2 no-underline text-fg">
          <span
            aria-hidden="true"
            className="flex-none flex items-center justify-center rounded-lg font-bold text-xs bg-accent text-accent-fg"
            style={{ width: 32, height: 32 }}
          >
            VN
          </span>
          <span className="ds-sb-label font-semibold">{dict.appName}</span>
        </Link>

        <div
          className={`ds-sb-label ds-card ds-lift mb-2 mx-0.5 hidden items-center gap-2.5 px-2.5 py-2 md:flex ${
            collapsed ? 'md:hidden' : ''
          }`}
          title={workspaceName}
        >
          <span
            aria-hidden="true"
            className="flex-none flex items-center justify-center rounded-md text-xs font-bold bg-surface-muted"
            style={{ width: 26, height: 26 }}
          >
            {workspaceName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="text-[10px] leading-none text-fg-muted">{dict.identity.personalWorkspace}</div>
            <div className="text-xs font-semibold truncate">{workspaceName}</div>
          </div>
        </div>

        <nav aria-label={dict.appName} className="flex flex-col gap-1">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
              className="ds-sb-link"
              title={item.label}
              onClick={() => setMobileOpen(false)}
            >
              <Icon name={item.icon} size={17} />
              <span className="ds-sb-label">{item.label}</span>
            </Link>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-1">
          {user.isSystemAdmin ? (
            <Link
              href="/ops"
              className="ds-sb-link"
              title={dict.settings.admin}
              onClick={() => setMobileOpen(false)}
            >
              <Icon name="admin" size={17} />
              <span className="ds-sb-label">{dict.settings.admin}</span>
            </Link>
          ) : null}
          <div className="ds-sb-label flex items-center gap-2.5 px-2 pt-2 pb-1" title={`${user.displayName} · ${user.email}`}>
            <span
              aria-hidden="true"
              className="flex-none flex items-center justify-center rounded-full text-xs font-bold bg-accent-soft text-accent"
              style={{ width: 30, height: 30 }}
            >
              {user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate" data-testid="current-user">
                {user.displayName}
              </div>
              <div className="text-[10px] truncate text-fg-muted">{user.email}</div>
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <LogoutButton dict={dict} />
            <button
              type="button"
              className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon ds-desktop-only"
              onClick={toggle}
              aria-label={collapsed ? dict.shell.expand : dict.shell.collapse}
              aria-expanded={!collapsed}
              title={collapsed ? dict.shell.expand : dict.shell.collapse}
              data-testid="sidebar-toggle"
            >
              <Icon name="panel" size={15} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
