'use client';

import { Fragment, type ReactNode } from 'react';
import { BUILD_VERSION } from '@/build-version.generated';
import { PRODUCT_VERSION, RELEASE_ENTRIES } from '@/release.generated';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Dictionary } from '@/lib/i18n';

/**
 * Version chip for the sidebar footer: shows the product version and, on click,
 * the changelog generated from CHANGELOG.md (each entry carries the commit that
 * released it, plus the running build's hash for bug reports).
 */
export function ReleaseInfo({ dict, collapsed = false }: { dict: Dictionary; collapsed?: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`ds-version-trigger${collapsed ? ' is-collapsed' : ''}`}
          aria-label={`${dict.shell.currentVersion} v${PRODUCT_VERSION}`}
          title={`v${PRODUCT_VERSION} · ${dict.shell.changelog}`}
          data-testid="release-info-trigger"
        >
          v{PRODUCT_VERSION}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="ds-release-popover" data-testid="release-info">
        <div className="ds-release-head">
          <span className="font-semibold text-sm">{dict.shell.changelog}</span>
          <span className="ml-auto mono text-[11px] text-fg-muted">
            v{PRODUCT_VERSION} · {dict.shell.build} {BUILD_VERSION}
          </span>
        </div>
        <div className="ds-release-list">
          {RELEASE_ENTRIES.length === 0 ? (
            <p className="text-xs text-fg-muted m-0">{dict.shell.noChanges}</p>
          ) : (
            RELEASE_ENTRIES.map((entry) => (
              <section key={entry.version} className="ds-release-entry" data-testid="release-entry">
                <h3 className="ds-release-version">
                  <span>v{entry.version}</span>
                  {entry.commit ? (
                    <>
                      <time className="ds-release-date" dateTime={entry.commit.date}>
                        {entry.commit.date}
                      </time>
                      <code className="ds-release-commit" title={entry.commit.hash} data-testid="release-commit">
                        {entry.commit.hash}
                      </code>
                    </>
                  ) : null}
                </h3>
                <ul className="ds-release-changes">
                  {entry.changes.map((change, index) => (
                    <li key={`${entry.version}-${index}`}>
                      <InlineCode text={change.text} />
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Changelog prose uses `backticks`; render those as <code> without a parser. */
function InlineCode({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith('`') && part.endsWith('`') ? (
          <code key={index}>{part.slice(1, -1)}</code>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}
