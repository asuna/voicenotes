'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

/** Mirror of the API's ApiTokenDto: never the secret, only its readable prefix. */
export interface ApiTokenDto {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'full';
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

interface Feedback {
  text: string;
  error: boolean;
}

/**
 * Personal API tokens (Settings → Account). The server renders the list; this
 * panel creates, rotates and revokes them and is the only place a raw secret is
 * ever shown — once, right after creation or rotation.
 */
export function ApiTokens({
  dict,
  locale,
  initialTokens,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  initialTokens: ApiTokenDto[];
}) {
  const copy = dict.settings.apiTokens;
  const [tokens, setTokens] = useState<ApiTokenDto[]>(initialTokens);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'full'>('read');
  const [expiry, setExpiry] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { dateStyle: 'medium' }),
    [locale],
  );

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setFeedback({ text: copy.nameRequired, error: true });
      return;
    }
    setPending('create');
    setFeedback(null);
    try {
      const response = await apiFetch('/api/settings/api-tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          scope,
          // The date input means "good through the end of that day", local time.
          ...(expiry ? { expiresAt: new Date(`${expiry}T23:59:59`).toISOString() } : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { apiToken?: ApiTokenDto; secret?: string; error?: { message?: string } }
        | null;
      if (!response.ok || !payload?.apiToken || !payload.secret) {
        setFeedback({ text: payload?.error?.message ?? copy.actionFailed, error: true });
        return;
      }
      setTokens((previous) => [...previous, payload.apiToken!]);
      setSecret(payload.secret);
      setCopied(false);
      setName('');
      setExpiry('');
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(null);
    }
  }

  async function rotate(token: ApiTokenDto): Promise<void> {
    setPending(`rotate:${token.id}`);
    setFeedback(null);
    try {
      const response = await apiFetch(`/api/settings/api-tokens/${token.id}/rotate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const payload = (await response.json().catch(() => null)) as
        | { apiToken?: ApiTokenDto; secret?: string; error?: { message?: string } }
        | null;
      if (!response.ok || !payload?.apiToken || !payload.secret) {
        setFeedback({ text: payload?.error?.message ?? copy.actionFailed, error: true });
        return;
      }
      setTokens((previous) => previous.map((item) => (item.id === token.id ? payload.apiToken! : item)));
      setSecret(payload.secret);
      setCopied(false);
      setConfirming(null);
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(null);
    }
  }

  async function revoke(token: ApiTokenDto): Promise<void> {
    setPending(`revoke:${token.id}`);
    setFeedback(null);
    try {
      const response = await apiFetch(`/api/settings/api-tokens/${token.id}`, { method: 'DELETE' });
      if (!response.ok) {
        setFeedback({ text: copy.actionFailed, error: true });
        return;
      }
      setTokens((previous) => previous.filter((item) => item.id !== token.id));
      setConfirming(null);
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setPending(null);
    }
  }

  async function copySecret(): Promise<void> {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      // Clipboard access can be denied; the secret is on screen to select.
    }
  }

  return (
    <section
      className="account-api-tokens"
      aria-labelledby="api-tokens-title"
      data-testid="api-tokens-panel"
    >
      <h2 id="api-tokens-title" className="section-title">{copy.title}</h2>
      <p className="page-description">{copy.description}</p>

      {secret ? (
        <div className="api-token-secret" role="status" data-testid="api-token-secret-panel">
          <p className="field-hint">{copy.secretHint}</p>
          <div className="api-token-secret-row">
            <code data-testid="api-token-secret">{secret}</code>
            <button type="button" className="btn" onClick={copySecret}>
              <Icon name="copy" size={16} />
              {copied ? copy.copied : copy.copy}
            </button>
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => setSecret(null)}
              aria-label={copy.hideSecret}
              title={copy.hideSecret}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      ) : null}

      <form className="api-token-form" onSubmit={create} aria-busy={pending === 'create'}>
        <div className="field">
          <label htmlFor="api-token-name">{copy.name}</label>
          <input
            id="api-token-name"
            value={name}
            maxLength={60}
            placeholder={copy.namePlaceholder}
            onChange={(event) => setName(event.target.value)}
            data-testid="api-token-name"
          />
        </div>
        <div className="field">
          <label htmlFor="api-token-scope">{copy.scope}</label>
          <select
            id="api-token-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value === 'full' ? 'full' : 'read')}
            data-testid="api-token-scope"
          >
            <option value="read">{copy.scopeRead}</option>
            <option value="full">{copy.scopeFull}</option>
          </select>
          <p className="field-hint">{scope === 'read' ? copy.scopeReadHint : copy.scopeFullHint}</p>
        </div>
        <div className="field">
          <label htmlFor="api-token-expiry">{copy.expiry}</label>
          <input
            id="api-token-expiry"
            type="date"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
            data-testid="api-token-expiry"
          />
          <p className="field-hint">{copy.expiryHint}</p>
        </div>
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={pending === 'create'}
            data-testid="api-token-create"
          >
            <Icon name="plus" size={16} />
            {pending === 'create' ? copy.creating : copy.create}
          </button>
        </div>
      </form>

      {feedback ? (
        <p className={feedback.error ? 'error-banner' : 'success-banner'} role={feedback.error ? 'alert' : 'status'}>
          {feedback.text}
        </p>
      ) : null}

      <p className="field-hint api-token-usage">{copy.usage}</p>

      {tokens.length === 0 ? (
        <p className="field-hint" data-testid="api-token-empty">{copy.listEmpty}</p>
      ) : (
        <ul className="api-token-list">
          {tokens.map((token) => (
            <li key={token.id} className="api-token-row" data-testid="api-token-row">
              <div className="api-token-head">
                <strong>{token.name}</strong>
                <code className="api-token-prefix">{token.prefix}…</code>
                <span className="api-token-scope">
                  {token.scope === 'read' ? copy.scopeRead : copy.scopeFull}
                </span>
              </div>
              <dl className="api-token-meta">
                <div>
                  <dt>{copy.created}</dt>
                  <dd>{dateFmt.format(new Date(token.createdAt))}</dd>
                </div>
                <div>
                  <dt>{copy.lastUsed}</dt>
                  <dd>{token.lastUsedAt ? dateFmt.format(new Date(token.lastUsedAt)) : copy.neverUsed}</dd>
                </div>
                <div>
                  <dt>{copy.expires}</dt>
                  <dd>{token.expiresAt ? dateFmt.format(new Date(token.expiresAt)) : copy.neverExpires}</dd>
                </div>
              </dl>
              <div className="api-token-actions">
                {confirming === token.id ? (
                  <>
                    <span className="field-hint">{copy.confirmRevoke}</span>
                    <button type="button" className="btn" onClick={() => setConfirming(null)}>
                      {copy.confirmCancel}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => revoke(token)}
                      disabled={pending === `revoke:${token.id}`}
                      data-testid="api-token-revoke-confirm"
                    >
                      {pending === `revoke:${token.id}` ? copy.revoking : copy.revoke}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => rotate(token)}
                      disabled={pending === `rotate:${token.id}`}
                      data-testid="api-token-rotate"
                    >
                      <Icon name="rotate" size={16} />
                      {pending === `rotate:${token.id}` ? copy.rotating : copy.rotate}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setConfirming(token.id)}
                      data-testid="api-token-revoke"
                    >
                      <Icon name="delete" size={16} />
                      {copy.revoke}
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
