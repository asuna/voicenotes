'use client';

import { usePathname } from 'next/navigation';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

const NAV_ITEMS = [
  { href: '/home', key: 'home' },
  { href: '/sessions', key: 'sessions' },
  { href: '/settings', key: 'settings' },
] as const;

export function AppNav({ dict }: { dict: Dictionary }) {
  const pathname = usePathname();
  return (
    <nav className="app-nav" aria-label={dict.appName}>
      {NAV_ITEMS.map((item) => (
        <a
          key={item.href}
          href={item.href}
          aria-current={pathname.startsWith(item.href) ? 'page' : undefined}
        >
          <Icon name={item.key === 'sessions' ? 'recording' : item.key} />
          {dict.nav[item.key]}
        </a>
      ))}
    </nav>
  );
}
