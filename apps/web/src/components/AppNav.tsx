'use client';

import { usePathname } from 'next/navigation';
import type { Dictionary } from '@/lib/i18n';

const NAV_ITEMS = [
  { href: '/home', key: 'home' },
  { href: '/sessions', key: 'sessions' },
  { href: '/todos', key: 'todos' },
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
          {dict.nav[item.key]}
        </a>
      ))}
    </nav>
  );
}
