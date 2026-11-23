'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export interface GoogleOAuthDto {
  enabled: boolean;
  source: 'database' | 'environment' | 'none';
  clientId: string;
  hasClientSecret: boolean;
  /** `null` means "on exactly when credentials resolve". */
  enabledOverride: boolean | null;
  environmentConfigured: boolean;
  redirectUri: string;
}

/**
 * Google sign-in settings. Credentials saved here override the environment
 * defaults; clearing them falls back again. The secret is write-only: the API
 * reports whether one exists and never returns its value.
 */
export function GoogleOAuthSettings({ dict, initial }: { dict: Dictionary; initial: GoogleOAuthDto }) {
  const [state, setState] = useState(initial);
  const [clientId, setClientId] = useState(initial.clientId);
  const [clientSecret, setClientSecret] = useState('');
  const [enabled, setEnabled] = useState(initial.enabledOverride ?? true);
  const [pending, setPending] = useState<'save' | 'clear' | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const copy = dict.ops.google;

  async function send(body: Record<string, unknown>, scope: 'save' | 'clear'): Promise<void> {
    setPending(scope);
    setFeedback(null);
    try {
      const response = await apiFetch('/api/ops/google-oauth', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setFeedback({ text: dict.errors.fallback, error: true });
        return;
      }
      const next = (await response.json()) as GoogleOAuthDto;
      setState(next);
      setClientId(next.clientId);
      setEnabled(next.enabledOverride ?? true);
      if (scope === 'clear') {
        setClientSecret('');
        setFeedback({ text: copy.cleared, error: false });
      } else {
        setClientSecret('');
        setFeedback({ text: copy.saved, error: false });
      }
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(null);
    }
  }

  async function onSave(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await send(
      {
        enabled,
        clientId,
        // An empty field means "keep the stored secret".
        ...(clientSecret ? { clientSecret } : {}),
      },
      'save',
    );
  }

  async function onClear(): Promise<void> {
    await send({ enabled: null, clientId: '', clientSecret: '' }, 'clear');
  }

  async function copyRedirectUri(): Promise<void> {
    try {
      await navigator.clipboard.writeText(state.redirectUri);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const sourceHint =
    state.source === 'database'
      ? copy.sourceDatabase
      : state.source === 'environment'
        ? copy.sourceEnvironment
        : copy.sourceNone;

  return (
    <section className="content-panel google-oauth-settings" aria-labelledby="google-oauth-heading">
      <div className="section-heading">
        <h2 id="google-oauth-heading" className="section-title">{copy.title}</h2>
        <span className={`user-status ${state.enabled ? 'is-active' : ''}`}>
          {state.enabled ? dict.ops.active : dict.ops.disabled}
        </span>
      </div>
      <p className="page-description">{copy.hint}</p>
      <p className="field-hint">{sourceHint}</p>

      <form onSubmit={onSave} aria-busy={pending === 'save'}>
        <fieldset className="auth-fields" disabled={pending !== null}>
          <legend className="sr-only">{copy.title}</legend>
          <div className="field">
            <label htmlFor="google-client-id">{copy.clientId}</label>
            <input
              id="google-client-id"
              name="clientId"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="field">
            <label htmlFor="google-client-secret">{copy.clientSecret}</label>
            <input
              id="google-client-secret"
              name="clientSecret"
              type="password"
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
              placeholder={state.hasClientSecret ? copy.secretSaved : copy.secretEmpty}
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="field-hint">{copy.writeOnlyHint}</p>
          </div>
          <div className="field checkbox-field">
            <input
              id="google-enabled"
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <label htmlFor="google-enabled">{copy.enabled}</label>
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="google-redirect-uri">{copy.redirectUri}</label>
          <div className="uri-copy">
            <input id="google-redirect-uri" value={state.redirectUri} readOnly spellCheck={false} />
            <button type="button" className="btn btn-secondary" onClick={copyRedirectUri}>
              {copied ? copy.copied : copy.copy}
            </button>
          </div>
        </div>

        <p className="field-hint">{copy.envHint}</p>
        <div className="policy-actions">
          <button type="submit" className="btn btn-primary" disabled={pending !== null}>
            {pending === 'save' ? copy.saving : copy.save}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClear} disabled={pending !== null}>
            {copy.clear}
          </button>
        </div>
        {feedback ? (
          <p
            className={feedback.error ? 'error-banner' : 'field-hint'}
            role={feedback.error ? 'alert' : undefined}
            data-testid="google-oauth-feedback"
          >
            {feedback.text}
          </p>
        ) : null}
      </form>
    </section>
  );
}
