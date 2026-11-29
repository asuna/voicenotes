'use client';

/**
 * Browser download helpers shared by the export controls: the API answers with
 * an attachment disposition (RFC 5987 for CJK names), so the file name is read
 * from the header and the body is handed to the browser as an object URL.
 */

/** Prefers the UTF-8 `filename*` form, falling back to the ASCII one. */
export function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // Fall through to the ASCII form below.
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1] ?? null;
}

export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
