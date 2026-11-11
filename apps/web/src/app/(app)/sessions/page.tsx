import { SessionsWorkspace } from '@/components/sessions/sessions-workspace';

export const metadata = { title: 'Voice Sessions' };

/** Sessions workspace: optional selection via ?selected=&tab=&q=. */
export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ selected?: string; tab?: string; q?: string }>;
}) {
  const params = await searchParams;
  return (
    <SessionsWorkspace
      selectedId={params.selected ?? null}
      q={params.q ?? ''}
      tab={params.tab ?? 'transcript'}
    />
  );
}
