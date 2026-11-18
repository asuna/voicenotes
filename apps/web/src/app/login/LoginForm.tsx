'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useApiMutation } from '@/lib/api-client';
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
  const { mutate, pending } = useApiMutation();
  const [error, setError] = useState<string | null>(errorText(dict, initialError ?? null));

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const data = new FormData(event.currentTarget);
    const result = await mutate('/api/auth/login', {
      email: data.get('email'),
      password: data.get('password'),
    });
    if (result.ok) {
      router.replace('/home');
      router.refresh();
    } else {
      setError(
        (result.code && (dict.errors as Record<string, string>)[result.code]) ||
          dict.errors.fallback,
      );
    }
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
