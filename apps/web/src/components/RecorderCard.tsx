'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { Dictionary } from '@/lib/i18n';

/**
 * Compact collapsed-by-default recorder card for the home dashboard: a header
 * row (mic + title + subtitle + chevron) that expands the full recorder
 * controls. The expansion is a shadcn Collapsible, so the trigger owns
 * aria-expanded and the content animates without local measuring.
 */
export function RecorderCard({
  dict,
  children,
}: {
  dict: Dictionary;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);

  // Clicking anywhere outside the expanded card (or pressing Escape) closes it,
  // so the recorder does not stay open over the page. Radix popovers/selects
  // launched from inside the recorder portal outside the card; those clicks are
  // still part of the interaction and must not collapse it.
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (cardRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('.ds-popover, .notification-center, .notification-panel')) return;
      setExpanded(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Escape inside an open popover/select belongs to that layer; only an
      // Escape with no popover focus collapses the recorder.
      const target = event.target;
      const active = document.activeElement;
      if (
        (target instanceof Element && target.closest('.ds-popover')) ||
        (active instanceof Element && active.closest('.ds-popover'))
      ) {
        return;
      }
      setExpanded(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);
  return (
    <Collapsible open={expanded} onOpenChange={setExpanded} asChild>
      <section ref={cardRef} className="ds-card ds-lift home-strip-card home-capture-card px-6 py-4" data-testid="home-recorder">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex w-full items-center gap-4 bg-transparent border-0 p-0 text-left cursor-pointer"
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
        </CollapsibleTrigger>
        {/* Floats over the content below (see .home-capture-pop) so expanding
            the recorder never pushes the list down. */}
        <CollapsibleContent className="ds-collapsible-content home-capture-pop" data-testid="home-recorder-panel">
          <div>{children}</div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
