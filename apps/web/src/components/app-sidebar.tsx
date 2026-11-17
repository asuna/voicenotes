'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { BrandMark } from '@/components/BrandMark';
import { UserMenu } from '@/components/ui/user-menu';
import { ReleaseInfo } from '@/components/ReleaseInfo';
import { WorkspaceSwitcher, type WorkspaceOption } from '@/components/workspace-switcher';
import { useSidebar } from '@/components/sidebar-context';

import { SIDEBAR_WIDTH } from '@/lib/sidebar';

const STORAGE_KEY = 'vn-sidebar-collapsed';

/**
 * Workspace sidebar.
 * - ≥md: static vertical rail; collapses 232px ↔ 64px (width animates via the
 *   --sb-w variable; the preference persists in localStorage).
 * - <md: overlay drawer that slides in from the left on top of the page,
 *   opened via SidebarTrigger, closed by backdrop tap, Escape, or navigation.
 */
export function AppSidebar({
  dict,
  locale,
  user,
  workspaces,
  activeWorkspaceId,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  user: { displayName: string; email: string; isSystemAdmin: boolean };
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
}) {
  const pathname = usePathname();
  const { mobileOpen, setMobileOpen } = useSidebar();
  const [collapsed, setCollapsed] = useState(false);

  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      /* storage unavailable (private mode) — stay expanded */
    }
  }, []);


  // The collapse preference only applies to the ≥md rail; the <md drawer is
  // always expanded, so footer/switcher chrome must render expanded there.
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const railCollapsed = isDesktop && collapsed;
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
    { href: '/ask', label: dict.nav.ask, icon: 'sparkles' as const, active: pathname.startsWith('/ask') },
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
        className={`ds-sb flex flex-col overflow-hidden border-border bg-surface px-3 py-3 md:static md:z-auto md:h-dvh md:w-[var(--sb-w)] md:translate-x-0 md:visible md:px-2.5 ${
          // On the sessions workspace the page renders its own merged sidebar
          // (nav + session list in one column); the standalone rail stays
          // drawer-only there so the page never shows two sidebars.
          pathname.startsWith('/sessions') ? 'md:hidden' : 'md:border-r'
        } ${
          mobileOpen
            ? 'max-md:translate-x-0 max-md:visible max-md:shadow-2xl'
            : 'max-md:invisible max-md:-translate-x-full'
        } max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[min(78vw,290px)] max-md:border-r max-md:transition-all max-md:duration-300`}
        data-testid="app-sidebar"
        aria-label={dict.appName}
        style={{
          ['--sb-w' as string]: `${collapsed ? SIDEBAR_WIDTH.collapsed : SIDEBAR_WIDTH.expanded}px`,
        }}
      >
        <Link href="/home" className="flex items-center gap-2.5 px-1.5 pb-2 no-underline text-fg">
          <span
            aria-hidden="true"
            className="flex-none flex items-center justify-center rounded-lg bg-accent text-accent-fg"
            style={{ width: 32, height: 32 }}
          >
            <BrandMark className="h-full w-full" />
          </span>
          <span className="ds-sb-label font-semibold">{dict.appName}</span>
        </Link>

        <div className="mb-2 mx-0.5">
          <WorkspaceSwitcher
            dict={dict}
            workspaces={workspaces}
            activeWorkspace={
              workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? {
                id: activeWorkspaceId,
                name: workspaces[0]?.name ?? '',
                kind: 'personal',
                role: 'owner',
              }
            }
            collapsed={railCollapsed}
            onWorkspaceChanged={() => setMobileOpen(false)}
            testId={pathname.startsWith('/sessions') ? 'workspace-switcher-button-drawer' : undefined}
          />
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
          <Link
            href="/docs"
            className="ds-sb-link"
            title={dict.docs.title}
            onClick={() => setMobileOpen(false)}
          >
            <Icon name="note" size={17} />
            <span className="ds-sb-label">{dict.docs.title}</span>
          </Link>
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
          <div className={`flex items-center px-2 pt-2 pb-1 ${collapsed ? 'md:justify-center md:px-0' : ''}`}>
            <UserMenu dict={dict} user={user} collapsed={railCollapsed} />
          </div>
          <div className={`flex items-center ${collapsed ? 'md:flex-col md:items-center md:gap-1' : 'justify-between'}`}>
            <ReleaseInfo dict={dict} locale={locale} collapsed={collapsed} />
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
