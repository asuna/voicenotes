'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

interface SidebarContextValue {
  /** Whether the overlay drawer is open on narrow (<md) viewports. */
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

/**
 * Mobile overlay-drawer state for the workspace sidebar. Desktop rendering is
 * CSS-driven and ignores this state entirely.
 */
export function SidebarProvider({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const value = useMemo(() => ({ mobileOpen, setMobileOpen }), [mobileOpen]);
  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function useSidebar(): SidebarContextValue {
  const ctx = useContext(SidebarContext);
  if (!ctx) throw new Error('useSidebar must be used within SidebarProvider');
  return ctx;
}
