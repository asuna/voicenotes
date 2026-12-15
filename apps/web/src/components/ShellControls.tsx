'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary, ThemePreference } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

function setCookie(name: string, value: string): void {
  document.cookie = `${name}=${value}; path=/; max-age=${180 * 24 * 60 * 60}; samesite=lax`;
}

export function ThemeSwitch({
  dict,
  current,
}: {
  dict: Dictionary;
  current: ThemePreference;
}) {
  const [pref, setPref] = useState<ThemePreference>(current);
  const [dark, setDark] = useState(current === 'dark');

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setDark(pref === 'dark' || (pref === 'system' && media.matches));
    sync();
    if (pref !== 'system') return;
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [pref]);

  function apply(next: ThemePreference) {
    setPref(next);
    setCookie('vn_theme', next);
    const nextDark =
      next === 'dark' ||
      (next === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    setDark(nextDark);
    document.documentElement.setAttribute('data-theme', nextDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme-pref', next);
  }

  const options: Array<{ value: ThemePreference; label: string }> = [
    { value: 'light', label: dict.theme.light },
    { value: 'dark', label: dict.theme.dark },
    { value: 'system', label: dict.theme.system },
  ];

  return (
    <>
      <div className="segmented theme-switch" role="group" aria-label={dict.theme.label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-label={option.label}
            title={option.label}
            aria-pressed={pref === option.value}
            onClick={() => apply(option.value)}
          >
            <Icon name={option.value} size={18} />
            <span className="sr-only">{option.label}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn btn-icon theme-toggle-mobile"
        aria-label={dark ? dict.theme.switchToLight : dict.theme.switchToDark}
        title={dark ? dict.theme.switchToLight : dict.theme.switchToDark}
        onClick={() => apply(dark ? 'light' : 'dark')}
        data-testid="theme-toggle-mobile"
      >
        <Icon name={dark ? 'dark' : 'light'} size={18} />
      </button>
    </>
  );
}

export function LanguageSwitch({
  dict,
  current,
}: {
  dict: Dictionary;
  current: string;
}) {
  const router = useRouter();
  const [locale, setLocale] = useState(current);

  function apply(next: string) {
    setLocale(next);
    setCookie('vn_locale', next);
    document.documentElement.setAttribute('lang', next);
    router.refresh();
  }

  return (
    <div className="segmented language-switch" role="group" aria-label={dict.language.label}>
      <button type="button" aria-pressed={locale === 'zh'} onClick={() => apply('zh')}>
        {dict.language.zh}
      </button>
      <button type="button" aria-pressed={locale === 'en'} onClick={() => apply('en')}>
        {dict.language.en}
      </button>
    </div>
  );
}

export function LogoutButton({ dict }: { dict: Dictionary }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      router.replace('/login');
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <button type="button" className="btn btn-icon logout-button" onClick={logout} disabled={pending} aria-label={dict.logout} title={dict.logout}>
      <Icon name="logout" size={18} />
      <span className="sr-only">{dict.logout}</span>
    </button>
  );
}
