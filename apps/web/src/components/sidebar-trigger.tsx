'use client';

import { useSidebar } from '@/components/sidebar-context';
import { Icon } from '@/components/Icon';

/** Hamburger button that opens the sidebar drawer on narrow viewports. */
export function SidebarTrigger({ label, className = '' }: { label: string; className?: string }) {
  const { mobileOpen, setMobileOpen } = useSidebar();
  return (
    <button
      type="button"
      className={`ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon ds-mobile-only ${className}`}
      aria-label={label}
      aria-expanded={mobileOpen}
      onClick={() => setMobileOpen(!mobileOpen)}
      data-testid="sidebar-menu-button"
    >
      <Icon name="panel" size={17} />
    </button>
  );
}
