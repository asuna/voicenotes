/**
 * The five blocks a summary-card poster is composed of, resolved from the
 * stored payload. Deliberately dependency-free (no imports, no Node built-ins)
 * so both the API and the browser renderer can use the same resolution.
 */

/** One resolved point: the line plus the optional second line under it. */
export interface PosterPoint {
  text: string;
  detail?: string;
}

export interface PosterSection {
  heading: string;
  items: ReadonlyArray<string | PosterPoint>;
}

export interface ImageSummaryBlocks {
  outline: string[];
  quotes: string[];
  points: PosterPoint[];
  actions: string[];
}

/** A card holds this many points at most; the rest are dropped. */
export const IMAGE_SUMMARY_MAX_POINTS = 10;

/** Old rows (and terse model output) store a point as a bare string. */
export function normalizePosterPoint(item: string | PosterPoint): PosterPoint {
  if (typeof item === 'string') return { text: item };
  return item.detail ? { text: item.text, detail: item.detail } : { text: item.text };
}

/**
 * Resolves the poster blocks in reading order: the chapters become the outline,
 * their items the points, and the golden lines and follow-ups ride along. A row
 * written before quotes/actions/detail existed still resolves.
 */
export function resolveImageSummaryBlocks(poster: {
  sections: ReadonlyArray<PosterSection>;
  quotes?: ReadonlyArray<string>;
  actions?: ReadonlyArray<string>;
}): ImageSummaryBlocks {
  return {
    outline: poster.sections.map((section) => section.heading).slice(0, 6),
    quotes: [...(poster.quotes ?? [])].slice(0, 2),
    points: poster.sections
      .flatMap((section) => section.items)
      .map(normalizePosterPoint)
      .slice(0, IMAGE_SUMMARY_MAX_POINTS),
    actions: [...(poster.actions ?? [])].slice(0, 4),
  };
}
