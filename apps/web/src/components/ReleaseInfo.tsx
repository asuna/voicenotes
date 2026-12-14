'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { BUILD_VERSION } from '@/build-version.generated';
import { PRODUCT_VERSION, RELEASE_ENTRIES, type ReleaseChange } from '@/release.generated';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Icon } from '@/components/Icon';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';

/**
 * Version chip for the sidebar footer: shows the product version and, on click,
 * the changelog generated from CHANGELOG.md (each entry carries the commit that
 * released it, plus the running build's hash for bug reports).
 */
export function ReleaseInfo({
  dict,
  locale,
  collapsed = false,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  collapsed?: boolean;
}) {
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    [],
  );

  async function copyHash(hash: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopiedHash(null), 1500);
    } catch {
      showToast(dict.shell.copyFailed, 'error');
    }
  }

  function commitButton(hash: string, testId: string): ReactNode {
    const copied = copiedHash === hash;
    const label = copied ? dict.shell.commitCopied : dict.shell.copyCommit;
    return (
      <button
        type="button"
        className={`ds-release-commit${copied ? ' is-copied' : ''}`}
        aria-label={`${label}: ${hash}`}
        title={`${label}: ${hash}`}
        onClick={() => void copyHash(hash)}
        data-testid={testId}
      >
        {hash}
        <Icon name={copied ? 'check' : 'copy'} size={11} />
      </button>
    );
  }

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
          <span className="ml-auto inline-flex items-center gap-1.5 mono text-[11px] text-fg-muted">
            v{PRODUCT_VERSION} · {dict.shell.build} {commitButton(BUILD_VERSION, 'release-build-commit')}
          </span>
        </div>
        <div className="ds-release-list">
          {RELEASE_ENTRIES.length === 0 ? (
            <p className="text-xs text-fg-muted m-0">{dict.shell.noChanges}</p>
          ) : (
            RELEASE_ENTRIES.map((entry) => {
              const changes = localizedChanges(entry.changes, locale);
              if (changes.length === 0) return null;
              return (
                <section key={entry.version} className="ds-release-entry" data-testid="release-entry">
                  <h3 className="ds-release-version">
                    <span>v{entry.version}</span>
                    {entry.commit ? (
                      <>
                        <time className="ds-release-date" dateTime={entry.commit.date}>
                          {entry.commit.date}
                        </time>
                        {commitButton(entry.commit.hash, 'release-commit')}
                      </>
                    ) : null}
                  </h3>
                  <ul className="ds-release-changes">
                    {changes.map((change, index) => (
                      <li key={`${entry.version}-${index}`}>
                        <InlineCode text={change.text} />
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Changelog entries may be written per language (`zh:` / `en:` markers in the
 * changeset). Show the UI language's variant; entries without markers — and
 * entries that only exist in the other language — fall back to what's there.
 */
function localizedChanges(changes: ReleaseChange[], locale: 'zh' | 'en'): ReleaseChange[] {
  const matching = changes.filter((change) => change.lang === locale);
  if (matching.length > 0) return matching;
  const unmarked = changes.filter((change) => change.lang === null);
  if (unmarked.length > 0) return unmarked;
  return changes;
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
