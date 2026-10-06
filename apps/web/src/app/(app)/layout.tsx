import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import { LogoutButton, LanguageSwitch, ThemeSwitch } from '@/components/ShellControls';
import type { ThemePreference } from '@/lib/i18n';
import { AppNav } from '@/components/AppNav';
import { NotificationCenter } from '@/components/NotificationCenter';

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
}

/**
 * Authenticated workspace shell. Server-validated on every navigation; there
 * is no workspace switcher in the MVP — the personal workspace is the only one.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const dict = await getDictionary();
  const meResponse = await apiFetch('/api/auth/me');
  if (!meResponse?.ok) {
    redirect('/login');
  }
  const session = (await meResponse.json()) as SessionPayload;
  const [theme, locale] = await Promise.all([getThemePreference(), getLocale()]);

  return (
    <>
      <header className="app-header">
        <a href="/home" className="brand">
          <span className="brand-mark" aria-hidden="true">
            VN
          </span>
          {dict.appName}
        </a>
        <AppNav dict={dict} />
        {session.user.isSystemAdmin ? (
          <a href="/ops" className="user-chip">
            {dict.settings.admin}
          </a>
        ) : null}
        <div className="header-actions">
          <span className="user-chip" data-testid="current-user">
            {session.user.displayName}
          </span>
          <NotificationCenter dict={dict} />
          <LanguageSwitch dict={dict} current={locale} />
          <ThemeSwitch dict={dict} current={theme as ThemePreference} />
          <LogoutButton dict={dict} />
        </div>
      </header>
      <main id="main-content" className="app-main">
        {children}
      </main>
    </>
  );
}
