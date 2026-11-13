'use client';

/**
 * Minimal toast store: module-level pub/sub so any client component can fire
 * feedback (`showToast`) without threading a provider through the tree.
 * Auto-dismisses; clicking a toast dismisses it early.
 */

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error';
}

type Listener = (toasts: ToastMessage[]) => void;

const AUTO_DISMISS_MS = 3500;

let seq = 0;
let toasts: ToastMessage[] = [];
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) listener(toasts);
}

export function showToast(text: string, tone: ToastMessage['tone'] = 'success'): void {
  const id = ++seq;
  toasts = [...toasts, { id, text, tone }];
  emit();
  timers.set(id, setTimeout(() => dismissToast(id), AUTO_DISMISS_MS));
}

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  if (!toasts.some((toast) => toast.id === id)) return;
  toasts = toasts.filter((toast) => toast.id !== id);
  emit();
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => {
    listeners.delete(listener);
  };
}
