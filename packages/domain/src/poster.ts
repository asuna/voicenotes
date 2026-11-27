/**
 * The five blocks a summary-card poster is composed of, resolved from the
 * stored payload. Deliberately dependency-free (no imports, no Node built-ins)
 * so both the API and the browser renderer can use the same resolution.
 */

export interface PosterSection {
  heading: string;
  items: string[];
}

export interface ImageSummaryBlocks {
  outline: string[];
  quotes: string[];
  points: string[];
  actions: string[];
}

/** A card holds this many one-line points at most; the rest are dropped. */
export const IMAGE_SUMMARY_MAX_POINTS = 10;

/**
 * Resolves the poster blocks in reading order: the chapters become the outline,
 * their items the points, and the golden lines and follow-ups ride along. A row
 * written before quotes/actions existed still resolves (both come back empty).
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
      .slice(0, IMAGE_SUMMARY_MAX_POINTS),
    actions: [...(poster.actions ?? [])].slice(0, 4),
  };
}
