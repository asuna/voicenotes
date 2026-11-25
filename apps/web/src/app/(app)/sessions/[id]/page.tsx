import { SessionsWorkspace } from '@/components/sessions/sessions-workspace';

export const metadata = { title: 'Voice Session' };

/**
 * Deep-link shape for a single voice session: renders the same master-detail
 * workspace as /sessions with this session preselected; unknown ids 404.
 */
export default async function LegacySessionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; t?: string; hl?: string }>;
}) {
  const { id } = await params;
  // Deep links carry the tab (and a citation's moment) too, so
  // /sessions/<id>?tab=mindmap opens the map.
  const { tab, t, hl } = await searchParams;
  const seekMs = t && Number.isFinite(Number(t)) && Number(t) >= 0 ? Number(t) : null;
  return (
    <SessionsWorkspace
      selectedId={id}
      tab={tab ?? 'transcript'}
      seekMs={seekMs}
      highlight={hl ?? null}
      requireExist
    />
  );
}
