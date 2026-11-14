'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type SettingsTab = 'account' | 'workspace' | 'providers';

/**
 * Settings tabs (shadcn Tabs on Radix). The active tab lives in the URL
 * (?tab=…) so a reload, a deep link or the browser back button land on the
 * same panel; only the active panel is server-rendered, which keeps the page
 * from shipping every settings surface at once.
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
  const router = useRouter();
  return (
    <Tabs
      value={value}
      onValueChange={(next) => router.replace(`/settings?tab=${next}`, { scroll: false })}
      className="settings-tabs"
    >
      <TabsList aria-label={tabs.find((tab) => tab.id === value)?.label}>
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} data-testid={`settings-tab-${tab.id}`}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={value}>{children}</TabsContent>
    </Tabs>
  );
}
