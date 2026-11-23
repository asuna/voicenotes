/**
 * Compact "when" for list columns: "2 weeks ago", "3 天前". Uses
 * Intl.RelativeTimeFormat so the wording follows the UI language, and keeps the
 * exact timestamp in a `title` attribute at the call site.
 */
const DIVISIONS: Array<{ amount: number; unit: Intl.RelativeTimeFormatUnit }> = [
  { amount: 60, unit: 'second' },
  { amount: 60, unit: 'minute' },
  { amount: 24, unit: 'hour' },
  { amount: 7, unit: 'day' },
  { amount: 4.34524, unit: 'week' },
  { amount: 12, unit: 'month' },
  { amount: Number.POSITIVE_INFINITY, unit: 'year' },
];

export function formatRelativeTime(iso: string, locale: string, now: number = Date.now()): string {
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return '';
  const formatter = new Intl.RelativeTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { numeric: 'auto' });
  let delta = (target - now) / 1000;
  for (const division of DIVISIONS) {
    if (Math.abs(delta) < division.amount) return formatter.format(Math.round(delta), division.unit);
    delta /= division.amount;
  }
  return formatter.format(Math.round(delta), 'year');
}
