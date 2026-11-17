'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/Icon';
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastTone,
} from '@/components/ui/toast';
import type { Dictionary } from '@/lib/i18n';
import {
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotifications,
  type NotificationDto,
} from '@/lib/notifications';

/** Keep the dock readable; the bell still lists every unread notification. */
const MAX_VISIBLE = 4;
/** Notifications are not transient feedback: keep them until the user acts. */
const PERSIST_MS = 60 * 60 * 1000;

type IconName = Parameters<typeof Icon>[0]['name'];

function toneFor(kind: string): ToastTone {
  if (kind === 'transcription_failed' || kind === 'note_failed') return 'danger';
  if (kind === 'recording_expiring') return 'warning';
  return 'accent';
}

function iconFor(kind: string): IconName {
  switch (kind) {
    case 'transcription_failed':
      return 'recording';
    case 'note_failed':
      return 'note';
    case 'recording_expiring':
      return 'clock';
    case 'export_done':
      return 'download';
    default:
      return 'notification';
  }
}

/**
 * Bottom-right floating notifications, shadcn Toast on Radix. Unread server
 * notifications stack oldest→newest so the newest lands at the bottom; when
 * there is more than one, a single "dismiss all" clears them and the bell.
 */
export function NotificationToasts({ dict }: { dict: Dictionary }) {
  const [items, setItems] = useState<NotificationDto[]>([]);

  useEffect(() => subscribeNotifications(setItems), []);

  if (items.length === 0) return null;
  // The API returns newest first; reverse so the newest is last (bottom).
  const visible = [...items].reverse().slice(-MAX_VISIBLE);

  return (
    <ToastProvider swipeDirection="right" duration={PERSIST_MS}>
      <div className="ds-notify-dock" data-testid="notification-dock">
        {items.length > 1 ? (
          <div className="ds-notify-toolbar">
            <span className="ds-notify-toolbar-label">
              <Icon name="notification" size={13} />
              {dict.notifications.title}
              <span className="ds-notify-count" aria-label={String(items.length)}>
                {items.length}
              </span>
            </span>
            <button
              type="button"
              className="ds-notify-dismiss-all"
              onClick={() => void markAllNotificationsRead()}
              data-testid="notification-dismiss-all"
            >
              {dict.notifications.dismissAll}
            </button>
          </div>
        ) : null}
        <ToastViewport className="ds-notify-viewport">
          {visible.map((item) => (
            <Toast
              key={item.id}
              open
              duration={PERSIST_MS}
              tone={toneFor(item.kind)}
              data-testid="notification-toast"
              data-notification-id={item.id}
              onOpenChange={(open) => {
                if (!open) void markNotificationRead(item.id);
              }}
            >
              <span className="ds-notify-toast-icon" aria-hidden="true">
                <Icon name={iconFor(item.kind)} size={15} />
              </span>
              <div className="ds-notify-toast-body">
                <ToastTitle>{item.title}</ToastTitle>
                <ToastDescription>{item.summary}</ToastDescription>
                {item.voiceSessionId ? (
                  <div className="ds-notify-toast-actions">
                    <ToastAction asChild altText={dict.sessions.open}>
                      <a
                        href={`/sessions/${item.voiceSessionId}`}
                        onClick={() => void markNotificationRead(item.id)}
                      >
                        {dict.sessions.open}
                      </a>
                    </ToastAction>
                  </div>
                ) : null}
              </div>
              <ToastClose
                aria-label={dict.notifications.dismiss}
                title={dict.notifications.dismiss}
              />
            </Toast>
          ))}
        </ToastViewport>
      </div>
    </ToastProvider>
  );
}
