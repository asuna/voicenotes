'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useApiMutation } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export function LoginForm({ dict, registrationEnabled }: { dict: Dictionary; registrationEnabled: boolean }) {
  const router = useRouter();
  const { mutate, pending } = useApiMutation();
  const [error, setError] = useState<string | null>(null);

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
        <div className="field">
          <label htmlFor="password">{dict.login.password}</label>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
          />
        </div>
        <button type="submit" className="btn btn-primary btn-busy" disabled={pending}>
          {pending ? dict.login.submitting : dict.login.submit}
        </button>
      </form>
      {registrationEnabled ? <p><Link href="/register">{dict.login.createAccount}</Link></p> : null}
    </section>
  );
}
