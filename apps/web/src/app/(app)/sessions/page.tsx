import { SessionsWorkspace } from '@/components/sessions/sessions-workspace';

export const metadata = { title: 'Voice Sessions' };

/** Sessions workspace: optional selection via ?selected=&tab=&q=. */
export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ selected?: string; tab?: string; q?: string; t?: string; hl?: string }>;
}) {
  const params = await searchParams;
  return (
    <SessionsWorkspace
      selectedId={params.selected ?? null}
      q={params.q ?? ''}
      tab={params.tab ?? 'transcript'}
      seekMs={parseSeek(params.t)}
      highlight={params.hl ?? null}
    />
  );
}

/** `?t=<ms>` from a citation link; anything unparsable is ignored. */
function parseSeek(raw: string | undefined): number | null {
  if (!raw) return null;
  const ms = Number(raw);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}
