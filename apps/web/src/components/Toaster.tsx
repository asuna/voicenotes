'use client';

import { useEffect, useState } from 'react';
import { dismissToast, subscribeToasts, type ToastMessage } from '@/lib/toast';

/**
 * Toast stack for the workspace shell. Fixed bottom-center where it stays away
 * from the player bar at the top of the detail page; toasts auto-dismiss and
 * can be clicked away.
 */
export function Toaster() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => subscribeToasts(setToasts), []);

  if (toasts.length === 0) return null;
  return (
    <div className="ds-toasts" data-testid="toasts">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`ds-toast ds-toast-${toast.tone}`}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          onClick={() => dismissToast(toast.id)}
        >
          {toast.text}
        </div>
      ))}
    </div>
  );
}
