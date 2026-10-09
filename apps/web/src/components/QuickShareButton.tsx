'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export function QuickShareButton({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);

  async function createAndCopyShare() {
    setPending(true);
    setError(false);
    setUrl('');
    setCopied(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/shares`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ includeTranscript: true }),
      });
      if (!response.ok) throw new Error('share_create_failed');
      const { shareId, urlToken } = (await response.json()) as { shareId: string; urlToken: string };
      const shareUrl = `${window.location.origin}/share/${shareId}?token=${encodeURIComponent(urlToken)}`;
      setUrl(shareUrl);
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopied(true);
      } catch {
        // Keep the URL visible so it can still be copied manually.
      }
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="quick-share-action">
      <button
        className="btn"
        type="button"
        onClick={() => void createAndCopyShare()}
        disabled={pending}
        data-testid={`quick-share-${sessionId}`}
      >
        {pending ? dict.share.creating : dict.sessions.quickShare}
      </button>
      {error ? <span className="session-action-error" role="alert">{dict.share.createFailed}</span> : null}
      {url ? (
        <div className="quick-share-result" role="status">
          <span>{copied ? dict.share.copied : dict.share.linkReady}</span>
          {!copied ? <input aria-label={dict.share.linkReady} readOnly value={url} onFocus={(event) => event.currentTarget.select()} /> : null}
          {!copied ? <button className="btn" type="button" onClick={() => void copyUrl()}>{dict.share.copy}</button> : null}
        </div>
      ) : null}
    </div>
  );
}
