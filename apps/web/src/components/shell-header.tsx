'use client';

import { usePathname } from 'next/navigation';
import type { Dictionary, ThemePreference } from '@/lib/i18n';
import { Icon } from '@/components/Icon';
import { LanguageSwitch, ThemeSwitch } from '@/components/ShellControls';
import { NotificationCenter } from '@/components/NotificationCenter';

/**
 * Slim global header for pages that don't provide their own chrome. Hidden on
 * /sessions where the master-detail panes carry their own header/footer.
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
  return (
    <header className="flex-none flex items-center gap-3 px-6 h-[54px] border-b border-border bg-surface">
      <span className="workspace-caption inline-flex items-center gap-2 text-sm font-semibold">
        <Icon name="recording" size={18} />
        {dict.appName}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <NotificationCenter dict={dict} />
        <LanguageSwitch dict={dict} current={locale} />
        <ThemeSwitch dict={dict} current={theme} />
      </div>
    </header>
  );
}
