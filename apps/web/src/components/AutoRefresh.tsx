'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const PROCESSING_STATUSES = new Set([
  'queued_transcription',
  'transcribing',
  'queued_note',
  'generating_note',
]);

/**
 * While a voice session is mid-pipeline, keep the server-rendered status
 * fresh. Stops as soon as the session reaches a terminal-ish state.
 */
export function AutoRefresh({ status, intervalMs = 2_500 }: { status: string; intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    if (!PROCESSING_STATUSES.has(status)) return;
    const timer = setInterval(() => {
      router.refresh();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [status, intervalMs, router]);

  return null;
}
