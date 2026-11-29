/**
 * Template filling for dictionary strings: `{name}` placeholders are replaced
 * from the values map (`'{count} tasks'` + `{ count: 3 }`).
 */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => String(values[key] ?? ''));
}
