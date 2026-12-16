'use client';

import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { PasswordField } from '@/components/PasswordField';

export interface MfaStatusDto {
  enabled: boolean;
  hasPassword: boolean;
  recoveryCodesRemaining: number;
}

interface Feedback {
  text: string;
  error: boolean;
}

function errorText(dict: Dictionary, code: string | null): string {
  return (code && (dict.errors as Record<string, string>)[code]) || dict.errors.fallback;
}

/** Self-service TOTP enrollment, recovery codes and removal (Settings → Account). */
export function MfaSettings({ dict, initial }: { dict: Dictionary; initial: MfaStatusDto }) {
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState<'setup' | 'confirm' | 'disable' | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [password, setPassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const copy = dict.settings.mfa;

  useEffect(() => {
    let cancelled = false;
    if (!setup) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 200 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [setup]);

  async function startSetup(): Promise<void> {
    if (busy) return;
    setBusy('setup');
    setFeedback(null);
    setRecoveryCodes(null);
    setCopied(false);
    try {
      const response = await apiFetch('/api/settings/mfa/setup', { method: 'POST' });
      const body = (await response.json().catch(() => null)) as
        | { secret?: string; otpauthUri?: string; error?: { code?: string; details?: { reason?: string } } }
        | null;
      if (!response.ok || !body?.secret || !body.otpauthUri) {
        const reason = body?.error?.details?.reason;
        setFeedback({
          text: reason === 'no_password_identity' ? copy.noPassword : errorText(dict, body?.error?.code ?? null),
          error: true,
        });
        return;
      }
      setSetup({ secret: body.secret, otpauthUri: body.otpauthUri });
      setCode('');
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function confirmSetup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy('confirm');
    setFeedback(null);
    try {
      const response = await apiFetch('/api/settings/mfa/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const body = (await response.json().catch(() => null)) as
        | { recoveryCodes?: string[]; error?: { code?: string } }
        | null;
      if (!response.ok || !body?.recoveryCodes) {
        setFeedback({ text: errorText(dict, body?.error?.code ?? null), error: true });
        return;
      }
      setRecoveryCodes(body.recoveryCodes);
      setStatus((current) => ({
        ...current,
        enabled: true,
        recoveryCodesRemaining: body.recoveryCodes!.length,
      }));
      setSetup(null);
      setCode('');
      setFeedback({ text: copy.successEnabled, error: false });
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function disable(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy('disable');
    setFeedback(null);
    setCopied(false);
    try {
      const response = await apiFetch('/api/settings/mfa/disable', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password, code: disableCode }),
      });
      const body = (await response.json().catch(() => null)) as
        | { enabled?: boolean; error?: { code?: string } }
        | null;
      if (!response.ok) {
        setFeedback({ text: errorText(dict, body?.error?.code ?? null), error: true });
        return;
      }
      setStatus((current) => ({ ...current, enabled: false, recoveryCodesRemaining: 0 }));
      setPassword('');
      setDisableCode('');
      setRecoveryCodes(null);
      setSetup(null);
      setFeedback({ text: copy.successDisabled, error: false });
    } catch {
      setFeedback({ text: dict.errors.network, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function copyRecoveryCodes(): Promise<void> {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="account-mfa" aria-labelledby="account-mfa-title" data-testid="mfa-settings">
      <h3 id="account-mfa-title" className="section-title">
        {copy.title}
        <span className="config-state" data-state={status.enabled ? 'configured' : 'unset'}>
          {status.enabled ? copy.statusEnabled : copy.statusDisabled}
        </span>
      </h3>
      <p className="page-description">{copy.description}</p>
      {feedback ? (
        <p
          className={feedback.error ? 'error-banner' : 'success-banner'}
          role={feedback.error ? 'alert' : 'status'}
          data-testid="mfa-feedback"
        >
          {feedback.text}
        </p>
      ) : null}

      {!status.enabled && !setup ? (
        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || !status.hasPassword}
            onClick={() => void startSetup()}
            data-testid="mfa-enable"
          >
            {copy.enable}
          </button>
          {!status.hasPassword ? <p className="field-hint m-0">{copy.noPassword}</p> : null}
        </div>
      ) : null}

      {!status.enabled && setup ? (
        <div className="mfa-setup">
          <p className="field-hint">{copy.setupHint}</p>
          {qrDataUrl ? (
            <img
              className="mfa-qr"
              src={qrDataUrl}
              alt={copy.scanHint}
              width={200}
              height={200}
              data-testid="mfa-qr"
            />
          ) : null}
          <p className="field-hint m-0">
            {copy.manualKey}: <code data-testid="mfa-secret">{setup.secret}</code>
          </p>
          <form onSubmit={(event) => void confirmSetup(event)}>
            <div className="field">
              <label htmlFor="mfa-setup-code">{copy.codeLabel}</label>
              <input
                id="mfa-setup-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                data-testid="mfa-setup-code"
              />
              <p className="field-hint">{copy.codeHint}</p>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={busy !== null} data-testid="mfa-confirm">
                {busy === 'confirm' ? copy.confirming : copy.confirm}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() => {
                  setSetup(null);
                  setCode('');
                }}
              >
                {copy.cancel}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {recoveryCodes ? (
        <div className="mfa-recovery" data-testid="mfa-recovery-codes">
          <h4 className="section-title">{copy.recoveryTitle}</h4>
          <p className="field-hint">{copy.recoveryHint}</p>
          <ol className="mfa-recovery-list">
            {recoveryCodes.map((value) => (
              <li key={value}>
                <code>{value}</code>
              </li>
            ))}
          </ol>
          <button type="button" className="btn" onClick={() => void copyRecoveryCodes()}>
            {copied ? copy.copied : copy.copyCodes}
          </button>
        </div>
      ) : null}

      {status.enabled ? (
        <form className="mfa-disable" onSubmit={(event) => void disable(event)}>
          <h4 className="section-title">{copy.disableTitle}</h4>
          <p className="field-hint">
            {copy.disableHint}
            {status.recoveryCodesRemaining > 0
              ? ` ${copy.recoveryRemaining.replace('{count}', String(status.recoveryCodesRemaining))}`
              : ''}
          </p>
          <PasswordField
            id="mfa-disable-password"
            name="password"
            label={copy.password}
            dict={dict}
            autoComplete="current-password"
          />
          <div className="field">
            <label htmlFor="mfa-disable-code">{copy.codeLabel}</label>
            <input
              id="mfa-disable-code"
              value={disableCode}
              onChange={(event) => setDisableCode(event.target.value)}
              required
              autoComplete="one-time-code"
              maxLength={64}
              data-testid="mfa-disable-code"
            />
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-danger-quiet" disabled={busy !== null} data-testid="mfa-disable">
              {busy === 'disable' ? copy.disabling : copy.disable}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
