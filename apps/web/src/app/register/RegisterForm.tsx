'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useApiMutation } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

export function RegisterForm({ dict }: { dict: Dictionary }) {
  const router = useRouter();
  const { mutate, pending } = useApiMutation();
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await mutate('/api/auth/register', {
      displayName: form.get('displayName'),
      email: form.get('email'),
      password: form.get('password'),
      locale: form.get('locale'),
    });
    if (result.ok) {
      router.replace('/home');
      router.refresh();
    } else {
      setError(result.code === 'conflict' ? dict.ops.emailExists : (result.code && (dict.errors as Record<string, string>)[result.code]) || dict.errors.fallback);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="register-title">
      <h1 id="register-title">{dict.register.title}</h1>
      <p>{dict.register.description}</p>
      {error ? <p className="error-banner" role="alert">{error}</p> : null}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="displayName">{dict.register.displayName}</label>
          <input id="displayName" name="displayName" required maxLength={80} autoComplete="name" />
        </div>
        <div className="field">
          <label htmlFor="email">{dict.register.email}</label>
          <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
        </div>
        <div className="field">
          <label htmlFor="password">{dict.register.password}</label>
          <input id="password" name="password" type="password" required minLength={10} maxLength={200} autoComplete="new-password" />
          <span className="field-hint">{dict.register.passwordHint}</span>
        </div>
        <div className="field">
          <label htmlFor="locale">{dict.language.label}</label>
          <select id="locale" name="locale" defaultValue="zh">
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary btn-busy" disabled={pending}>
          {pending ? dict.register.submitting : dict.register.submit}
        </button>
      </form>
      <p><Link href="/login">{dict.register.backToLogin}</Link></p>
    </section>
  );
}
