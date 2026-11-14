'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApiMutation } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

export function InitForm({ dict, locale, locales }: { dict: Dictionary; locale: string; locales: string[] }) {
  const router = useRouter();
  const { mutate, pending } = useApiMutation();
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const data = new FormData(event.currentTarget);
    const result = await mutate('/api/instance/init', {
      email: data.get('email'),
      displayName: data.get('displayName'),
      password: data.get('password'),
      locale: data.get('locale'),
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
    <section className="auth-card" aria-labelledby="init-title">
      <h1 id="init-title">{dict.init.title}</h1>
      <p className="hint">{dict.init.description}</p>
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <form onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="displayName">{dict.init.displayName}</label>
          <input
            id="displayName"
            name="displayName"
            type="text"
            required
            maxLength={80}
            autoComplete="name"
          />
        </div>
        <div className="field">
          <label htmlFor="email">{dict.init.email}</label>
          <input id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div className="field">
          <label htmlFor="password">{dict.init.password}</label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            aria-describedby="password-hint"
          />
          <p className="field-hint" id="password-hint">
            {dict.init.passwordHint}
          </p>
        </div>
        <div className="field">
          <label htmlFor="locale">{dict.language.label}</label>
          <SelectCombobox
            id="locale"
            name="locale"
            defaultValue={locale}
            ariaLabel={dict.language.label}
            testId="init-locale"
            searchable={false}
            options={locales.map((code) => ({
              value: code,
              label: code === 'zh' ? dict.language.zh : dict.language.en,
            }))}
          />
        </div>
        <button type="submit" className="btn btn-primary btn-busy" disabled={pending}>
          {pending ? dict.init.submitting : dict.init.submit}
        </button>
      </form>
    </section>
  );
}
