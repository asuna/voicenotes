'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';

export function SessionTitleEditor({
  dict,
  sessionId,
  initialTitle,
  status,
  statusLabel,
  editRequest = 0,
}: {
  dict: Dictionary;
  sessionId: string;
  initialTitle: string;
  status: string;
  statusLabel: string;
  /** Increment to open the editor programmatically (mobile ⋯ menu). */
  editRequest?: number;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle);
  const [draft, setDraft] = useState(initialTitle);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editRequest > 0) {
      setDraft(title);
      setError(null);
      setEditing(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextTitle = draft.trim();
    if (!nextTitle) {
      setError(dict.sessions.titleRequired);
      return;
    }

    setPending(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: nextTitle }),
      });
      if (!response.ok) {
        setError(dict.sessions.titleSaveFailed);
        return;
      }
      const body = (await response.json()) as { session: { title: string } };
      setTitle(body.session.title);
      setDraft(body.session.title);
      setEditing(false);
      router.refresh();
      showToast(dict.sessions.titleSaved);
    } catch {
      setError(dict.sessions.titleSaveFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="session-title-row">
      {editing ? (
        <form className="session-title-form" onSubmit={(event) => void save(event)}>
          <input
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={180}
            required
            aria-label={dict.sessions.title}
            data-testid="session-title-input"
          />
          <button className="btn btn-primary" type="submit" disabled={pending} data-testid="session-title-save">
            {pending ? dict.providers.saving : dict.sessions.saveTitle}
          </button>
          <button
            className="btn"
            type="button"
            disabled={pending}
            onClick={() => { setDraft(title); setError(null); setEditing(false); }}
            data-testid="session-title-cancel"
          >
            {dict.transcriptEdit.cancel}
          </button>
        </form>
      ) : (
        <>
          <h1 className="page-title" title={title} data-testid="session-title">{title}</h1>
          <button
            type="button"
            className="btn session-title-edit"
            aria-label={dict.sessions.editTitle}
            onClick={() => { setDraft(title); setError(null); setEditing(true); }}
            data-testid="session-title-edit"
          >
            {dict.sessions.editTitle}
          </button>
        </>
      )}
      <span className={`status-chip status-${status}`} data-testid="session-status">{statusLabel}</span>
      {error ? <p className="session-title-error" role="alert">{error}</p> : null}
    </div>
  );
}
