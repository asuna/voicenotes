'use client';

import { useEffect, useLayoutEffect, useState } from 'react';

// useLayoutEffect warns during SSR; on the server it is a no-op anyway.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Tracks `(max-width: <maxWidth>px)` for layouts that must render one branch or
 * the other (a table on wide screens, stacked cards on phones).
 *
 * Returns `null` until the client has resolved the query, so the server renders
 * neither branch and a phone never paints the wide variant for a frame. The
 * layout effect resolves it before the first paint; it re-runs on rotation.
 */
export function useNarrowViewport(maxWidth: number): boolean | null {
  const [narrow, setNarrow] = useState<boolean | null>(null);

  useIsoLayoutEffect(() => {
    const query = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [maxWidth]);

  return narrow;
}
