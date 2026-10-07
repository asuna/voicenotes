'use client';

import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

interface Preview {
  id: string;
  status: 'generating' | 'ready' | 'accepted' | 'rejected' | 'expired' | 'failed';
  candidateTitle: string | null;
  candidateMarkdown: string | null;
  sourceTranscriptRevision: number | null;
}


export function NotePreviewControls({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmStale, setConfirmStale] = useState(false);

  async function refreshPreview() {
    const response = await apiFetch(`/api/sessions/${sessionId}/note-preview/latest`);
    if (!response?.ok) return;
    const body = (await response.json()) as { preview: Preview | null };
    setPreview(body.preview);
  }

  useEffect(() => {
    void refreshPreview();
  }, [sessionId]);

  useEffect(() => {
    if (preview?.status !== 'generating') return;
    const timer = window.setInterval(() => void refreshPreview(), 1200);
    return () => window.clearInterval(timer);
  }, [preview?.status, sessionId]);

  async function regenerate() {
    setBusy(true);
    setError(null);
    setConfirmStale(false);
    const response = await apiFetch(`/api/sessions/${sessionId}/note-preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (response?.ok) {
      await refreshPreview();
    } else if (response?.status === 409) {
      setError(dict.notePreview.alreadyRunning);
    } else {
      setError(dict.errors.fallback);
    }
    setBusy(false);
  }

  async function accept() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const response = await apiFetch(`/api/sessions/${sessionId}/note-preview/${preview.id}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(confirmStale ? { confirmStale: true } : {}),
    });
    if (response?.ok) {
      setPreview(null);
      router.refresh();
    } else if (response?.status === 409) {
      setConfirmStale(true);
      setError(dict.notePreview.stale);
    } else {
      setError(dict.errors.fallback);
    }
    setBusy(false);
  }

  async function reject() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const response = await apiFetch(`/api/sessions/${sessionId}/note-preview/${preview.id}/reject`, { method: 'POST' });
    if (response?.ok) {
      setPreview(null);
    } else {
      setError(dict.errors.fallback);
    }
    setBusy(false);
  }

  return (
    <section className="note-preview-controls" data-testid="note-preview-controls">
      <button type="button" className="btn" onClick={() => void regenerate()} disabled={busy || preview?.status === 'generating'} data-testid="note-regenerate">
        {preview?.status === 'generating' ? dict.notePreview.generating : dict.notePreview.regenerate}
      </button>
      {error ? <p className="error-banner" role="alert">{error}</p> : null}
      {preview?.status === 'generating' ? <p className="field-hint" role="status">{dict.notePreview.generating}</p> : null}
      {preview?.status === 'ready' ? (
        <div className="note-preview" data-testid="note-preview">
          <h3>{dict.notePreview.title}</h3>
          {preview.candidateTitle ? <h4>{preview.candidateTitle}</h4> : null}
          <div className="markdown-body" data-testid="note-preview-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.candidateMarkdown ?? ''}</ReactMarkdown>
          </div>
          <p className="field-hint">{dict.notePreview.sourceRevision}: #{preview.sourceTranscriptRevision}</p>
          {confirmStale ? <p role="alert">{dict.notePreview.confirmStale}</p> : null}
          <div className="note-actions">
            <button type="button" className="btn btn-primary" onClick={() => void accept()} disabled={busy} data-testid="note-preview-accept">
              {confirmStale ? dict.notePreview.acceptStale : dict.notePreview.accept}
            </button>
            <button type="button" className="btn" onClick={() => void reject()} disabled={busy} data-testid="note-preview-reject">
              {dict.notePreview.reject}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
