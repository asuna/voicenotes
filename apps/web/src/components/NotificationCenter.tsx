'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

interface NotificationDto {
  id: string;
  kind: string;
  title: string;
  summary: string;
  read: boolean;
  createdAt: string;
  voiceSessionId: string | null;
}

export function NotificationCenter({ dict }: { dict: Dictionary }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationDto[]>([]);

  async function load() {
    const response = await apiFetch('/api/notifications?unread=true');
    if (response?.ok) {
      const body = (await response.json()) as { notifications: NotificationDto[] };
      setItems(body.notifications);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, []);

  async function markRead(id: string) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    setItems((current) => current.filter((item) => item.id !== id));
  }

  return (
    <div className="notification-center">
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
                    onClick={() => void markRead(item.id)}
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
