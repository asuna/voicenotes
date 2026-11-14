'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import { ConfirmPopover } from '@/components/ui/confirm-popover';
import type { Dictionary } from '@/lib/i18n';

export function DeleteSessionButton({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  async function deleteSession() {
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
      <ConfirmPopover
        testId="session-delete"
        title={dict.sessions.deleteSession}
        description={dict.sessions.deleteConfirm}
        confirmLabel={dict.sessions.deleteConfirmAction}
        cancelLabel={dict.transcriptEdit.cancel}
        onConfirm={() => deleteSession()}
        trigger={
          <button
            className="btn btn-danger-quiet"
            type="button"
            disabled={pending}
            data-testid="session-delete"
          >
            {pending ? dict.providers.saving : dict.sessions.deleteSession}
          </button>
        }
      />
      {error ? <p className="session-title-error" role="alert">{dict.sessions.deleteFailed}</p> : null}
    </div>
  );
}
