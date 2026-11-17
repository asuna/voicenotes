'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { BrandMark } from '@/components/BrandMark';
import { ReleaseInfo } from '@/components/ReleaseInfo';
import { UserMenu, type SidebarUser } from '@/components/ui/user-menu';
import { WorkspaceSwitcher, type WorkspaceOption } from '@/components/workspace-switcher';

/**
 * Navigation chrome of the merged sessions sidebar: the rail's brand,
 * workspace switcher and primary nav, stacked above the session list. The
 * admin entry and the user menu sit in SessionsSidebarFooter below the list so
 * every page keeps the same rail layout (user menu pinned to the bottom). On
 * the sessions workspace the standalone rail is drawer-only (<md), so this
 * component carries the navigation at md+.
 */
export function SessionsSidebarNav({
  dict,
  workspaces,
  activeWorkspaceId,
}: {
  dict: Dictionary;
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
}) {
  const pathname = usePathname();
  const nav = [
    { href: '/home', label: dict.nav.home, icon: 'home' as const, active: pathname.startsWith('/home') },
    { href: '/sessions', label: dict.nav.sessions, icon: 'recording' as const, active: true },
    { href: '/ask', label: dict.nav.ask, icon: 'sparkles' as const, active: false },
    { href: '/settings', label: dict.nav.settings, icon: 'settings' as const, active: pathname.startsWith('/settings') },
  ];

  return (
    <div className="max-md:hidden flex-none flex flex-col px-2.5 pt-3">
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
          collapsed={false}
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
          >
            <Icon name={item.icon} size={17} />
            <span className="ds-sb-label">{item.label}</span>
          </Link>
        ))}
      </nav>

    </div>
  );
}

/**
 * Bottom block of the merged sessions sidebar: the admin entry and the user
 * menu, pinned to the bottom of the column exactly like the standalone rail
 * (which additionally keeps its collapse toggle below them). Keeps the user
 * menu in the same place whether you are on /home or /sessions.
 */
export function SessionsSidebarFooter({
  dict,
  locale,
  user,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  user: SidebarUser;
}) {
  return (
    <div
      className="max-md:hidden flex-none flex flex-col gap-1 px-2.5 pb-3"
      data-testid="sessions-sidebar-footer"
    >
      <Link href="/docs" className="ds-sb-link" title={dict.docs.title}>
        <Icon name="note" size={17} />
        <span className="ds-sb-label">{dict.docs.title}</span>
      </Link>
      {user.isSystemAdmin ? (
        <Link href="/ops" className="ds-sb-link" title={dict.settings.admin}>
          <Icon name="admin" size={17} />
          <span className="ds-sb-label">{dict.settings.admin}</span>
        </Link>
      ) : null}

      <div className="flex items-center px-2 pt-1 pb-1">
        <UserMenu dict={dict} user={user} collapsed={false} />
      </div>
      <div className="flex items-center px-3 pb-1">
        <ReleaseInfo dict={dict} locale={locale} />
      </div>
    </div>
  );
}
