/**
 * The product mark: a waveform on the left resolving into note lines on the
 * right — spoken audio turned into a written note. The paths are drawn in
 * `currentColor` inside a 64-unit square that already includes the mark's
 * padding, so the same geometry serves the favicon (`app/icon.svg`) and the
 * inline tiles.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M15 25V39" strokeWidth="5" />
        <path d="M23 18V46" strokeWidth="5" />
        <path d="M31 23V41" strokeWidth="5" />
        <path d="M39 21.5H50" strokeWidth="4" />
        <path d="M39 32H50" strokeWidth="4" />
        <path d="M39 42.5H45" strokeWidth="4" />
      </g>
    </svg>
  );
}
