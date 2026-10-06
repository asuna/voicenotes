'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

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
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn"
        aria-label={dict.notifications.title}
        onClick={() => setOpen((current) => !current)}
        data-testid="notifications-button"
      >
        🔔{items.length > 0 ? ` (${items.length})` : ''}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={dict.notifications.title}
          style={{
            position: 'absolute',
            right: 0,
            top: '2.5rem',
            minWidth: '18rem',
            maxWidth: '20rem',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            boxShadow: 'var(--shadow)',
            zIndex: 50,
            padding: '0.75rem',
          }}
          data-testid="notifications-panel"
        >
          {items.length === 0 ? (
            <p className="field-hint">{dict.notifications.empty}</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.5rem' }}>
              {items.map((item) => (
                <li key={item.id} style={{ borderBottom: '1px solid var(--border)', paddingBottom: '0.5rem' }}>
                  <strong style={{ fontSize: '0.9rem' }}>{item.title}</strong>
                  <p style={{ margin: 0, fontSize: '0.85rem' }}>{item.summary}</p>
                  {item.voiceSessionId ? (
                    <a href={`/sessions/${item.voiceSessionId}`} style={{ fontSize: '0.85rem' }}>
                      {dict.todos.open}
                    </a>
                  ) : null}
                  {' '}
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: '0.8rem', padding: '0.1rem 0.5rem' }}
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
