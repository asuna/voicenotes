'use client';

import { apiFetch } from './api-client';

export interface NotificationDto {
  id: string;
  kind: string;
  title: string;
  summary: string;
  read: boolean;
  createdAt: string;
  voiceSessionId: string | null;
}

/**
 * One store for unread notifications, shared by the bell and the floating
 * toasts. A single 30s poll keeps both surfaces in sync: marking a toast read
 * removes it from the bell too, and vice versa.
 */
type Listener = (items: NotificationDto[]) => void;

const POLL_MS = 30_000;

let items: NotificationDto[] = [];
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight: Promise<void> | null = null;

function emit(): void {
  for (const listener of [...listeners]) listener(items);
}

async function fetchUnread(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const response = await apiFetch('/api/notifications?unread=true');
      if (!response?.ok) return;
      const body = (await response.json()) as { notifications?: NotificationDto[] };
      items = body.notifications ?? [];
      emit();
    } catch {
      // Keep the last known list; the next poll retries.
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function subscribeNotifications(listener: Listener): () => void {
  listeners.add(listener);
  listener(items);
  if (!timer) {
    void fetchUnread();
    timer = setInterval(() => void fetchUnread(), POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Optimistically removes one unread notification, restoring it on failure. */
export async function markNotificationRead(id: string): Promise<void> {
  if (!items.some((item) => item.id === id)) return;
  const previous = items;
  items = items.filter((item) => item.id !== id);
  emit();
  try {
    const response = await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    if (!response?.ok) {
      items = previous;
      emit();
    }
  } catch {
    items = previous;
    emit();
  }
}

/** "Dismiss all": clears every unread notification behind both surfaces. */
export async function markAllNotificationsRead(): Promise<void> {
  if (items.length === 0) return;
  const previous = items;
  items = [];
  emit();
  try {
    const response = await apiFetch('/api/notifications/read-all', { method: 'POST' });
    if (!response?.ok) {
      items = previous;
      emit();
    }
  } catch {
    items = previous;
    emit();
  }
}
