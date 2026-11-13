'use client';

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import type { Dictionary } from '@/lib/i18n';

/**
 * Compact collapsed-by-default recorder card for the home dashboard: a
 * header row (mic + title + subtitle + chevron) that expands the full
 * recorder controls.
 */
export function RecorderCard({
  dict,
  children,
}: {
  dict: Dictionary;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="ds-card ds-lift px-6 py-5" data-testid="home-recorder">
      <button
        type="button"
        className="group flex w-full items-center gap-4 bg-transparent border-0 p-0 text-left cursor-pointer"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        data-testid="home-recorder-toggle"
      >
        <span
          aria-hidden="true"
          className="flex-none flex items-center justify-center rounded-full bg-accent text-accent-fg transition-colors group-hover:bg-accent-hover"
          style={{ width: 52, height: 52 }}
        >
          <Icon name="microphone" size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold m-0">{dict.home.recorderCta}</h2>
          <span className="block text-xs text-fg-muted truncate mt-0.5">{dict.home.recorderSub}</span>
        </span>
        <Icon
          name="caretDown"
          size={16}
          className={`flex-none opacity-40 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded ? <div className="mt-3">{children}</div> : null}
    </section>
  );
}
