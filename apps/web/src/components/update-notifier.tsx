'use client';

import { useEffect, useRef, useState } from 'react';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

import { BUILD_VERSION } from '@/build-version.generated';
const POLL_INTERVAL_MS = 5 * 60 * 1000;
const SNOOZE_MS = 60 * 60 * 1000;

/**
 * Non-blocking "new version available" prompt. Polls the build identity on
 * focus and every 5 minutes; when it differs from the version this page was
 * loaded with, a toast offers a refresh. Never reloads on its own, so an
 * active recording or unfinished edit is never interrupted.
 */
export function UpdateNotifier({ dict }: { dict: Dictionary }) {
  const [stale, setStale] = useState(false);
  const snoozeUntilRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const response = await fetch('/ui-version', { cache: 'no-store' });
        if (!response.ok) return;
        const data = (await response.json()) as { version?: string };
        if (cancelled) return;
        if (data.version && data.version !== BUILD_VERSION) {
          if (Date.now() >= snoozeUntilRef.current) setStale(true);
        } else {
          setStale(false);
        }
      } catch {
        /* offline or navigating — try again on the next tick */
      }
    }
    check();
    const timer = setInterval(check, POLL_INTERVAL_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  function dismiss() {
    snoozeUntilRef.current = Date.now() + SNOOZE_MS;
    setStale(false);
  }

  if (!stale) return null;
  return (
    <div
      className="fixed z-[25] bottom-4 left-4 right-4 sm:left-auto sm:max-w-sm ds-card p-4 ds-page-enter"
      role="status"
      data-testid="update-prompt"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="flex-none flex items-center justify-center rounded-lg bg-accent-soft text-accent"
          style={{ width: 30, height: 30 }}
        >
          <Icon name="sparkles" size={17} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold m-0">{dict.updates.available}</p>
          <p className="text-xs m-0 mt-0.5 text-fg-muted">{dict.updates.body}</p>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 mt-3">
        <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={dismiss}>
          {dict.updates.dismiss}
        </button>
        <button
          type="button"
          className="ds-btn ds-btn-primary ds-btn-sm"
          onClick={() => window.location.reload()}
          data-testid="update-reload"
        >
          {dict.updates.action}
        </button>
      </div>
    </div>
  );
}
