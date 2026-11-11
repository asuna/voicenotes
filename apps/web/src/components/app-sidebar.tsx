'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { LogoutButton } from '@/components/ShellControls';

const STORAGE_KEY = 'vn-sidebar-collapsed';
const WIDE = 232;
const NARROW = 64;

/**
 * Workspace sidebar. Below the md breakpoint it is a CSS-only horizontal top
 * bar (works without JavaScript); above md it is a vertical rail that
 * collapses to an icon strip (width animates via the --sb-w variable and the
 * preference persists in localStorage).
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
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      /* storage unavailable (private mode) — stay expanded */
    }
  }, []);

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
    <aside
      className={`ds-sb ${collapsed ? 'ds-collapsed' : ''} flex-none flex flex-row flex-wrap items-center gap-1 border-b border-border bg-surface px-3 py-2 md:h-dvh md:flex-col md:items-stretch md:gap-1 md:border-b-0 md:border-r md:px-2.5 md:py-3 overflow-hidden`}
      data-testid="app-sidebar"
      style={{ ['--sb-w' as string]: `${collapsed ? NARROW : WIDE}px` }}
    >
      <Link
        href="/home"
        className="flex items-center gap-2.5 px-1.5 md:pb-2 no-underline text-fg md:px-1.5"
      >
        <span
          aria-hidden="true"
          className="flex-none flex items-center justify-center rounded-lg font-bold text-xs bg-accent text-accent-fg"
          style={{ width: 32, height: 32 }}
        >
          VN
        </span>
        <span className="ds-sb-label font-semibold max-[480px]:hidden">{dict.appName}</span>
      </Link>

      <div
        className="ds-sb-label ds-card ds-lift hidden md:flex items-center gap-2.5 px-2.5 py-2 mb-2 mx-0.5"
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

      <nav
        aria-label={dict.appName}
        className="flex flex-row items-center gap-1 md:flex-col md:items-stretch md:gap-1 md:w-full"
      >
        {nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={item.active ? 'page' : undefined}
            className="ds-sb-link"
            title={item.label}
          >
            <Icon name={item.icon} size={17} />
            <span className="ds-sb-label text-xs md:text-[0.87rem] max-[480px]:hidden">{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="flex flex-row items-center gap-1 ml-auto md:ml-0 md:mt-auto md:flex-col md:items-stretch md:gap-1 md:w-full md:pt-1">
        {user.isSystemAdmin ? (
          <Link href="/ops" className="ds-sb-link" title={dict.settings.admin}>
            <Icon name="admin" size={17} />
            <span className="ds-sb-label text-xs md:text-[0.87rem]">{dict.settings.admin}</span>
          </Link>
        ) : null}
        <div
          className="ds-sb-label flex items-center gap-2.5 md:px-2 pt-2 pb-1 flex-1 md:flex-none"
          title={`${user.displayName} · ${user.email}`}
        >
          <span
            aria-hidden="true"
            className="flex-none flex items-center justify-center rounded-full text-xs font-bold bg-accent-soft text-accent"
            style={{ width: 30, height: 30 }}
          >
            {user.displayName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 hidden md:block">
            <div className="text-xs font-semibold truncate" data-testid="current-user">
              {user.displayName}
            </div>
            <div className="text-[10px] truncate text-fg-muted">{user.email}</div>
          </div>
        </div>
        <div className="flex items-center gap-1 md:w-full md:justify-between">
          <LogoutButton dict={dict} />
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon max-md:hidden"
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
  );
}
