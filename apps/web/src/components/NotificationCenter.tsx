'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import type { Dictionary } from '@/lib/i18n';
import {
  markNotificationRead,
  subscribeNotifications,
  type NotificationDto,
} from '@/lib/notifications';

/**
 * Top-right unread bell. Shares the notification store with the bottom-right
 * toast dock, so either surface can dismiss an item and both update.
 */
export function NotificationCenter({ dict }: { dict: Dictionary }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationDto[]>([]);
  const centerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => subscribeNotifications(setItems), []);

  // Clicking outside the bell/panel dismisses the list.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (centerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div ref={centerRef} className="notification-center">
      <button
        type="button"
        className="btn btn-icon notification-trigger"
        aria-label={dict.notifications.title}
        title={dict.notifications.title}
        aria-expanded={open}
        aria-controls={open ? 'notifications-panel' : undefined}
        onClick={() => setOpen((current) => !current)}
        data-testid="notifications-button"
      >
        <Icon name="notification" />
        {items.length > 0 ? <span className="notification-count">{items.length}</span> : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={dict.notifications.title}
          id="notifications-panel"
          className="notification-panel"
          data-testid="notifications-panel"
        >
          <h2 className="notification-title">{dict.notifications.title}</h2>
          {items.length === 0 ? (
            <p className="field-hint">{dict.notifications.empty}</p>
          ) : (
            <ul className="notification-list">
              {items.map((item) => (
                <li key={item.id}>
                  <strong>{item.title}</strong>
                  <p>{item.summary}</p>
                  {item.voiceSessionId ? (
                    <a href={`/sessions/${item.voiceSessionId}`}>
                      {dict.sessions.open}
                    </a>
                  ) : null}
                  {' '}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void markNotificationRead(item.id)}
                  >
                    {dict.notifications.markRead}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
