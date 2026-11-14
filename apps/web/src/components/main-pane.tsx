'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/**
 * Main pane with route-aware chrome: legacy pages (/settings, /ops) keep the
 * centered .app-main layout from globals.css; redesigned pages (/home,
 * /sessions) get a full-bleed flex pane and manage scrolling internally.
 * The legacy branch owns the scroll — the shell is h-dvh overflow-hidden, so
 * without it those pages would clip past the viewport (no page scroll).
 */
export function MainPane({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const legacy = pathname.startsWith('/settings') || pathname.startsWith('/ops');
  return legacy ? (
    <main id="main-content" className="relative flex-1 min-h-0 overflow-y-auto outline-none" tabIndex={-1}>
      <div className="app-main">{children}</div>
    </main>
  ) : (
    <main id="main-content" className="relative flex-1 min-h-0 flex flex-col overflow-hidden outline-none" tabIndex={-1}>
      {children}
    </main>
  );
}
