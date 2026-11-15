import type { Metadata } from 'next';
import { PublicTranscriptShare } from '@/components/PublicTranscriptShare';
import { getDictionary } from '@/lib/prefs';

export const metadata: Metadata = {
  title: 'Shared content',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function PublicSharePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const [{ id }, query, dict] = await Promise.all([params, searchParams, getDictionary()]);
  return (
    <PublicTranscriptShare
      key={`${id}:${query.token ?? ''}`}
      shareId={id}
      token={query.token ?? ''}
      labels={dict.share}
      playerDict={dict}
    />
  );
}
