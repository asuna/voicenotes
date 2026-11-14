'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { UiLocale } from '@voicenotes/domain';
import { useApiMutation } from '@/lib/api-client';
import { LOCALE_COOKIE, type Dictionary } from '@/lib/i18n';
import { PasswordField } from '@/components/PasswordField';
import { Icon } from '@/components/Icon';
import { SelectCombobox } from '@/components/ui/select-combobox';

export function RegisterForm({ dict, locale }: { dict: Dictionary; locale: UiLocale }) {
  const router = useRouter();
  const { mutate, pending } = useApiMutation();
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await mutate('/api/auth/register', {
      displayName: form.get('displayName'), email: form.get('email'),
      password: form.get('password'), locale: form.get('locale'),
    });
    if (result.ok) {
      document.cookie = `${LOCALE_COOKIE}=${form.get('locale')}; path=/; max-age=${180 * 24 * 60 * 60}; samesite=lax`;
      router.replace('/home');
      router.refresh();
    } else if (result.code === 'forbidden') {
      setClosed(true);
      setError(dict.register.closed);
    } else {
      setError(result.code === 'conflict' ? dict.ops.emailExists : (result.code && (dict.errors as Record<string, string>)[result.code]) || dict.errors.fallback);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="register-title">
      <h1 id="register-title">{dict.register.title}</h1>
      <p className="hint">{dict.register.description}</p>
      <form onSubmit={submit} aria-busy={pending}>
        <fieldset className="auth-fields" disabled={pending || closed}>
          <legend className="sr-only">{dict.register.title}</legend>
          <div className="field">
            <label htmlFor="displayName">{dict.register.displayName}</label>
            <input id="displayName" name="displayName" required maxLength={80} autoComplete="name" />
          </div>
          <div className="field">
            <label htmlFor="email">{dict.register.email}</label>
            <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false} />
          </div>
          <PasswordField id="password" label={dict.register.password} hint={dict.register.passwordHint} dict={dict} />
          <div className="field">
            <label htmlFor="locale">{dict.language.label}</label>
            <SelectCombobox
              id="locale"
              name="locale"
              defaultValue={locale}
              ariaLabel={dict.language.label}
              testId="register-locale"
              searchable={false}
              options={[
                { value: 'zh', label: '中文' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>
        </fieldset>
        <div aria-live="polite">{error ? <p className="error-banner" role="alert">{error}</p> : null}</div>
        <button type="submit" className="btn btn-primary btn-busy" disabled={pending || closed}>
          {pending ? dict.register.submitting : dict.register.submit}
        </button>
      </form>
      <p className="auth-privacy"><Icon name="admin" size={18} />{dict.register.privacyHint}</p>
      <p className="auth-footer"><Link href="/login">{dict.register.backToLogin}</Link></p>
    </section>
  );
}
