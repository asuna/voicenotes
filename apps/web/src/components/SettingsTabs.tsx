'use client';

import type { ReactNode } from 'react';
import { PageTabs } from '@/components/PageTabs';

export type SettingsTab = 'account' | 'workspace' | 'providers';

/**
 * Settings tabs: three panels grouped behind `?tab=` (see PageTabs).
 */
export function SettingsTabs({
  value,
  tabs,
  children,
}: {
  value: SettingsTab;
  tabs: Array<{ id: SettingsTab; label: string }>;
  children: ReactNode;
}) {
  return (
    <PageTabs value={value} tabs={tabs} path="/settings" testIdPrefix="settings">
      {children}
    </PageTabs>
  );
}
