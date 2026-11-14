'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/**
 * URL-backed page tabs (shadcn Tabs on Radix). The active tab lives in `?tab=`,
 * so a reload, a deep link or the browser back button land on the same panel.
 * Callers render only the active panel, which keeps a page from shipping every
 * surface at once.
 */
export function PageTabs<T extends string>({
  value,
  tabs,
  path,
  testIdPrefix,
  children,
}: {
  value: T;
  tabs: Array<{ id: T; label: string }>;
  /** Path the tab query is applied to, e.g. `/settings`. */
  path: string;
  /** Prefix for the trigger test ids: `<prefix>-tab-<id>`. */
  testIdPrefix: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Tabs
      value={value}
      onValueChange={(next) => router.replace(`${path}?tab=${next}`, { scroll: false })}
      className="page-tabs"
    >
      <TabsList aria-label={tabs.find((tab) => tab.id === value)?.label}>
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} data-testid={`${testIdPrefix}-tab-${tab.id}`}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={value}>{children}</TabsContent>
    </Tabs>
  );
}
