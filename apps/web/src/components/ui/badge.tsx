import { cn } from '@/lib/cn';
import type { Dictionary } from '@/lib/i18n';

/** Session status → badge tone (breathing dot on live tones). */
const STATUS_TONES: Record<string, 'muted' | 'accent' | 'warn' | 'danger' | 'live'> = {
  uploaded: 'muted',
  cancelled: 'muted',
  queued_transcription: 'warn',
  queued_note: 'warn',
  transcribing: 'live',
  generating_note: 'live',
  transcription_failed: 'danger',
  note_failed: 'danger',
  completed: 'accent',
};

export function statusTone(status: string): 'muted' | 'accent' | 'warn' | 'danger' | 'live' {
  return STATUS_TONES[status] ?? 'muted';
}

/** Colored status pill. `label` comes from the i18n dictionary. */
export function StatusBadge({
  status,
  dict,
  className,
}: {
  status: string;
  dict: Dictionary;
  className?: string;
}) {
  const tone = statusTone(status);
  return (
    <span className={cn('ds-badge', `ds-badge-${tone}`, className)}>
      {tone === 'live' ? <span className="ds-dot" aria-hidden="true" /> : null}
      {dict.sessions.statusLabels[status] ?? status}
    </span>
  );
}

/** Generic pill for non-status labels. */
export function Badge({
  tone = 'muted',
  children,
  className,
}: {
  tone?: 'muted' | 'accent' | 'warn' | 'danger' | 'live';
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn('ds-badge', `ds-badge-${tone}`, className)}>{children}</span>;
}
