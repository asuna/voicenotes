import { SessionsWorkspace } from '@/components/sessions/sessions-workspace';

export const metadata = { title: 'Voice Session' };

/**
 * Deep-link shape for a single voice session: renders the same master-detail
 * workspace as /sessions with this session preselected; unknown ids 404.
 */
export default async function LegacySessionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SessionsWorkspace selectedId={id} tab="transcript" requireExist />;
}
