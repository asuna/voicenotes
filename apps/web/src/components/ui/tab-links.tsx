import Link from 'next/link';

/**
 * Server-rendered tab strip (role=tablist) whose tabs are links — the active
 * tab lives in the URL, so every pane is deep-linkable and reload-stable.
 * The animated underline is pure CSS (shell.css .ds-tab).
 */
export function TabLinks<T extends string>({
  tabs,
  current,
  buildHref,
  ariaLabel,
}: {
  tabs: Array<{ key: T; label: string }>;
  current: T | string;
  buildHref: (key: T) => string;
  ariaLabel: string;
}) {
  return (
    // Wraps between tabs on phones: five labels cannot fit one 320px row, and
    // a horizontally scrolling strip hides tabs nobody scrolls to.
    <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap items-center border-b border-border px-1">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          role="tab"
          aria-selected={current === tab.key}
          aria-label={tab.label}
          className="ds-tab"
          href={buildHref(tab.key)}
          scroll={false}
          prefetch={false}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}
