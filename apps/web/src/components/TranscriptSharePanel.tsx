'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

type ShareLabels = Dictionary['share'];
interface ShareItem {
  id: string;
  includeTranscript: boolean;
  includeAudio: boolean;
  hasPassword: boolean;
  expired: boolean;
  revoked: boolean;
  accessCount: number;
  createdAt: string;
}

export function TranscriptSharePanel({ sessionId, labels }: { sessionId: string; labels: ShareLabels }) {
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [includeAudio, setIncludeAudio] = useState(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [createdUrl, setCreatedUrl] = useState('');
  const [copied, setCopied] = useState(false);

  async function loadShares() {
    const response = await apiFetch(`/api/sessions/${sessionId}/shares`);
    if (response.ok) setShares(((await response.json()) as { shares: ShareItem[] }).shares);
  }

  useEffect(() => { void loadShares(); }, [sessionId]);

  async function createShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setCreatedUrl('');
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/shares`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          includeTranscript: true,
          includeAudio,
          ...(password ? { password } : {}),
          ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        }),
      });
      if (!response.ok) throw new Error('create_failed');
      const { shareId, urlToken } = (await response.json()) as { shareId: string; urlToken: string };
      setCreatedUrl(`${window.location.origin}/share/${shareId}?token=${encodeURIComponent(urlToken)}`);
      setPassword('');
      setExpiresAt('');
      await loadShares();
    } catch {
      setError(labels.createFailed);
    } finally {
      setPending(false);
    }
  }

  async function revoke(id: string) {
    const response = await apiFetch(`/api/shares/${id}/revoke`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    if (response.ok) await loadShares();
  }

  async function updateAudio(id: string, includeAudio: boolean) {
    const response = await apiFetch(`/api/shares/${id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ includeAudio }),
    });
    if (response.ok) await loadShares();
  }

  async function copyLink() {
    await navigator.clipboard.writeText(createdUrl);
    setCopied(true);
  }

  return (
    <section className="content-panel share-panel" aria-labelledby="transcript-share-title">
      <h2 id="transcript-share-title" className="sidebar-title">{labels.title}</h2>
      <p className="field-hint">{labels.hint}</p>
      <form className="share-form" onSubmit={createShare}>
        <label className="field">
          <span>{labels.password}</span>
          <input type="password" minLength={6} maxLength={200} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={labels.passwordHint} autoComplete="new-password" />
        </label>
        <label className="field">
          <span>{labels.expiresAt}</span>
          <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
        </label>
        <label className="field" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input type="checkbox" checked={includeAudio} onChange={(event) => setIncludeAudio(event.target.checked)} />
          <span>{labels.includeAudio}</span>
        </label>
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? labels.creating : labels.create}</button>
      </form>
      {error ? <p className="error-banner" role="alert">{error}</p> : null}
      {createdUrl ? (
        <div className="share-created" role="status">
          <p>{labels.linkReady}</p>
          <input aria-label={labels.linkReady} readOnly value={createdUrl} onFocus={(event) => event.currentTarget.select()} />
          <button className="btn" type="button" onClick={() => void copyLink()}>{copied ? labels.copied : labels.copy}</button>
        </div>
      ) : null}
      <ul className="share-list">
        {shares.length === 0 ? <li className="field-hint">{labels.noShares}</li> : shares.map((share) => {
          const status = share.revoked ? labels.revoked : share.expired ? labels.expired : labels.active;
          const editable = !share.revoked && !share.expired;
          return (
            <li key={share.id} className="share-list-item">
              <span>{status} · {labels.accessCount}: {share.accessCount}{share.hasPassword ? ' · 🔒' : ''}{!editable && share.includeAudio ? ' · 🔊' : ''}</span>
              {editable ? (
                <div className="share-list-actions">
                  <label className="share-list-toggle">
                    <input
                      type="checkbox"
                      checked={share.includeAudio}
                      onChange={(event) => void updateAudio(share.id, event.target.checked)}
                      data-testid={`share-audio-toggle-${share.id}`}
                    />
                    <span>{labels.includeAudio}</span>
                  </label>
                  <button className="btn btn-danger" type="button" onClick={() => void revoke(share.id)}>{labels.revoke}</button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
