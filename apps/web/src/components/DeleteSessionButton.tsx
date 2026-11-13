'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';

export function DeleteSessionButton({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  async function deleteSession() {
    if (!window.confirm(dict.sessions.deleteConfirm)) return;

    setPending(true);
    setError(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/delete`, { method: 'POST' });
      if (!response.ok) {
        setError(true);
        return;
      }
      showToast(dict.sessions.sessionDeleted);
      router.push('/sessions');
      router.refresh();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="session-delete-action">
      <button
        className="btn btn-danger-quiet"
        type="button"
        onClick={() => void deleteSession()}
        disabled={pending}
        data-testid="session-delete"
      >
        {pending ? dict.providers.saving : dict.sessions.deleteSession}
      </button>
      {error ? <p className="session-title-error" role="alert">{dict.sessions.deleteFailed}</p> : null}
    </div>
  );
}
