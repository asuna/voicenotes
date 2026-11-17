'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Dictionary, ThemePreference } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { LanguageSwitch, ThemeSwitch } from '@/components/ShellControls';
import { NotificationCenter } from '@/components/NotificationCenter';
import { SidebarTrigger } from '@/components/sidebar-trigger';

/**
 * Page-level control bar: the hamburger that opens the sidebar drawer (<md),
 * the brand caption, and the global controls pinned top-right (notifications,
 * language, theme). Purely presentational so both the shell layout and the
 * sessions workspace can host the same bar.
 */
export function ShellTopBar({
  dict,
  locale,
  theme,
}: {
  dict: Dictionary;
  locale: string;
  theme: ThemePreference;
}) {
  const pathname = usePathname();
  return (
    <header className="shell-topbar flex-none flex items-center gap-2 max-[480px]:gap-1.5 px-6 max-[480px]:px-3 h-[54px] border-b border-border bg-surface">
      <SidebarTrigger label={dict.shell.expand} />
      <span className="workspace-caption inline-flex items-center gap-2 text-sm font-semibold max-[480px]:hidden">
        <Icon name="recording" size={18} />
        {dict.appName}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <Link
          href="/docs"
          className="btn btn-icon"
          aria-label={dict.docs.title}
          aria-current={pathname.startsWith('/docs') ? 'page' : undefined}
          title={dict.docs.title}
          data-testid="api-reference-link"
        >
          <Icon name="docs" size={18} />
        </Link>
        <NotificationCenter dict={dict} />
        <LanguageSwitch dict={dict} current={locale} />
        <ThemeSwitch dict={dict} current={theme} />
      </div>
    </header>
  );
}

/**
 * Global header for pages that don't provide their own chrome. Hidden on
 * /sessions: the merged sidebar there spans the full height of the rail, so
 * the sessions workspace renders ShellTopBar inside its own content column
 * instead of stretching a header across the sidebar as well.
 */
export function ShellHeader({
  dict,
  locale,
  theme,
}: {
  dict: Dictionary;
  locale: string;
  theme: ThemePreference;
}) {
  const pathname = usePathname();
  if (pathname.startsWith('/sessions')) return null;
  return <ShellTopBar dict={dict} locale={locale} theme={theme} />;
}
