'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { Icon } from '@/components/Icon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Dictionary } from '@/lib/i18n';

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

/**
 * Share settings for one session, opened inline as a shadcn Popover instead of
 * navigating to the sessions detail page's share tab. Mirrors the settings of
 * TranscriptSharePanel (optional password / expiry, one-time link with copy,
 * existing links with revoke) in a compact form.
 */
export function SessionSharePopover({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const labels = dict.share;
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [includeAudio, setIncludeAudio] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [createdUrl, setCreatedUrl] = useState('');
  const [copied, setCopied] = useState(false);

  async function loadShares() {
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/shares`);
      if (response.ok) setShares(((await response.json()) as { shares: ShareItem[] }).shares);
    } catch {
      // The list is secondary; creation still works without it.
    }
  }

  useEffect(() => {
    if (open) void loadShares();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  async function createShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(false);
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
      if (!response.ok) throw new Error('share_create_failed');
      const { shareId, urlToken } = (await response.json()) as { shareId: string; urlToken: string };
      setCreatedUrl(`${window.location.origin}/share/${shareId}?token=${encodeURIComponent(urlToken)}`);
      setPassword('');
      setExpiresAt('');
      setCopied(false);
      await loadShares();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  async function revoke(id: string) {
    try {
      const response = await apiFetch(`/api/shares/${id}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (response.ok) await loadShares();
    } catch {
      // Keep the stale list; reopening refreshes it.
    }
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(createdUrl);
      setCopied(true);
    } catch {
      // The read-only input stays selectable for manual copies.
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
          aria-label={dict.sessions.quickShare}
          aria-haspopup="dialog"
          title={dict.sessions.quickShare}
          data-testid={`session-share-${sessionId}`}
        >
          <Icon name="share" size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 max-h-[min(24rem,70vh)] overflow-y-auto"
        aria-label={labels.title}
        data-testid={`session-share-panel-${sessionId}`}
      >
        <p className="text-sm font-semibold m-0">{labels.title}</p>
        <p className="field-hint mt-1 mb-0">{labels.hint}</p>
        <form className="mt-2 flex flex-col gap-2" onSubmit={createShare}>
          <input
            className="ds-input text-sm"
            type="password"
            minLength={6}
            maxLength={200}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={labels.passwordHint}
            aria-label={labels.password}
            autoComplete="new-password"
            data-testid={`session-share-password-${sessionId}`}
          />
          <input
            className="ds-input text-sm"
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
            aria-label={labels.expiresAt}
          />
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={includeAudio}
              onChange={(event) => setIncludeAudio(event.target.checked)}
              data-testid={`session-share-audio-${sessionId}`}
            />
            <span>{labels.includeAudio}</span>
          </label>
          <button
            type="submit"
            className="ds-btn ds-btn-primary ds-btn-sm"
            disabled={pending}
            data-testid={`session-share-create-${sessionId}`}
          >
            {pending ? labels.creating : labels.create}
          </button>
        </form>
        {error ? (
          <p className="session-action-error mt-2 mb-0" role="alert">
            {labels.createFailed}
          </p>
        ) : null}
        {createdUrl ? (
          <div className="mt-2 flex flex-col gap-1" role="status" data-testid={`session-share-link-${sessionId}`}>
            <p className="text-xs m-0">{copied ? labels.copied : labels.linkReady}</p>
            <div className="flex items-center gap-1">
              <input
                className="ds-input text-xs min-w-0 flex-1"
                aria-label={labels.linkReady}
                readOnly
                value={createdUrl}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button type="button" className="ds-btn ds-btn-sm flex-none" onClick={() => void copyUrl()}>
                {copied ? labels.copied : labels.copy}
              </button>
            </div>
          </div>
        ) : null}
        <div className="mt-3 border-t border-border pt-2">
          {shares.length === 0 ? (
            <p className="field-hint m-0">{labels.noShares}</p>
          ) : (
            shares.map((share) => {
              const status = share.revoked ? labels.revoked : share.expired ? labels.expired : labels.active;
              return (
                <div
                  key={share.id}
                  className="flex items-center justify-between gap-2 py-1 text-xs text-fg-muted"
                >
                  <span className="min-w-0 truncate">
                    {status} · {labels.accessCount}: {share.accessCount}
                    {share.hasPassword ? ' · 🔒' : ''}
                    {share.includeAudio ? ' · 🔊' : ''}
                  </span>
                  {!share.revoked && !share.expired ? (
                    <button
                      type="button"
                      className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-danger flex-none"
                      onClick={() => void revoke(share.id)}
                      data-testid={`session-share-revoke-${share.id}`}
                    >
                      {labels.revoke}
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
