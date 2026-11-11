import { cn } from '@/lib/cn';

/** Thin animated progress bar; indeterminate (no value) shows a full bar. */
export function Progress({
  value,
  className,
}: {
  value?: number | null;
  className?: string;
}) {
  const clamped = value == null ? null : Math.min(100, Math.max(0, value));
  return (
    <div
      className={cn('ds-progress flex-1', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped ?? undefined}
    >
      <i style={clamped != null ? { width: `${clamped}%` } : undefined} />
    </div>
  );
}
