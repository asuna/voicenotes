'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { PasswordField } from '@/components/PasswordField';

function errorText(dict: Dictionary, code: string | null): string | null {
  if (!code) return null;
  return (dict.errors as Record<string, string>)[code] ?? dict.errors.fallback;
}

export function LoginForm({
  dict,
  registrationEnabled,
  googleOAuthEnabled,
  initialError,
}: {
  dict: Dictionary;
  registrationEnabled: boolean;
  googleOAuthEnabled: boolean;
  /** Failure code from a Google round-trip, e.g. `google_account_disabled`. */
  initialError?: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(errorText(dict, initialError ?? null));
  const [step, setStep] = useState<'password' | 'mfa'>('password');
  const [challengeToken, setChallengeToken] = useState('');

  async function finishSignIn(): Promise<void> {
    router.replace('/home');
    router.refresh();
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const data = new FormData(event.currentTarget);
      const response = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: data.get('email'),
          password: data.get('password'),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { mfaRequired?: boolean; challengeToken?: string; error?: { code?: string } }
        | null;
      if (!response.ok) {
        setError(errorText(dict, payload?.error?.code ?? null) ?? dict.errors.fallback);
        return;
      }
      if (payload?.mfaRequired && payload.challengeToken) {
        setChallengeToken(payload.challengeToken);
        setStep('mfa');
        return;
      }
      await finishSignIn();
    } catch {
      setError(dict.errors.network);
    } finally {
      setPending(false);
    }
  }

  async function onSubmitMfa(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !challengeToken) return;
    setError(null);
    setPending(true);
    try {
      const data = new FormData(event.currentTarget);
      const response = await apiFetch('/api/auth/login/mfa', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challengeToken,
          code: data.get('code'),
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { code?: string } }
          | null;
        const code = payload?.error?.code ?? null;
        if (code === 'mfa_challenge_invalid') {
          setStep('password');
          setChallengeToken('');
        }
        setError(errorText(dict, code) ?? dict.errors.fallback);
        return;
      }
      await finishSignIn();
    } catch {
      setError(dict.errors.network);
    } finally {
      setPending(false);
    }
  }

  if (step === 'mfa') {
    return (
      <section className="auth-card" aria-labelledby="login-mfa-title">
        <h1 id="login-mfa-title">{dict.login.mfaTitle}</h1>
        {error ? (
          <p className="error-banner" role="alert">
            {error}
          </p>
        ) : null}
        <p className="field-hint">{dict.login.mfaHint}</p>
        <form onSubmit={onSubmitMfa} data-testid="login-mfa-form">
          <div className="field">
            <label htmlFor="mfa-code">{dict.login.mfaCode}</label>
            <input
              id="mfa-code"
              name="code"
              type="text"
              required
              autoFocus
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              maxLength={64}
              data-testid="login-mfa-code"
            />
          </div>
          <button type="submit" className="btn btn-primary btn-busy" disabled={pending}>
            {pending ? dict.login.mfaSubmitting : dict.login.mfaSubmit}
          </button>
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() => {
              setStep('password');
              setChallengeToken('');
              setError(null);
            }}
          >
            {dict.login.mfaBack}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="auth-card" aria-labelledby="login-title">
      <h1 id="login-title">{dict.login.title}</h1>
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <form onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="email">{dict.login.email}</label>
          <input id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <PasswordField id="password" label={dict.login.password} dict={dict} autoComplete="current-password" />
        <button type="submit" className="btn btn-primary btn-busy" disabled={pending}>
          {pending ? dict.login.submitting : dict.login.submit}
        </button>
      </form>
      {googleOAuthEnabled ? (
        <>
          <p className="auth-divider">{dict.login.divider}</p>
          {/* A full-page navigation, not a fetch: the API answers with the Google redirect. */}
          <a className="btn btn-google" href="/api/auth/google/start" data-testid="google-signin">
            <span className="btn-google-mark" aria-hidden="true">
              G
            </span>
            {dict.login.google}
          </a>
        </>
      ) : null}
      {registrationEnabled ? <p className="auth-footer"><Link href="/register">{dict.login.createAccount}</Link></p> : null}
    </section>
  );
}
