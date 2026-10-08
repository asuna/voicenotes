import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import { LogoutButton, LanguageSwitch, ThemeSwitch } from '@/components/ShellControls';
import type { ThemePreference } from '@/lib/i18n';
import { AppNav } from '@/components/AppNav';
import { NotificationCenter } from '@/components/NotificationCenter';
import { Icon } from '@/components/Icon';

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
}

/**
 * Authenticated workspace shell. Server-validated on every navigation; there
 * is no workspace switcher in phase 2 — the personal workspace is the only one.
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
    <div className="app-shell">
      <aside className="app-sidebar">
        <a href="/home" className="brand">
          <span className="brand-mark" aria-hidden="true">VN</span>
          <span>{dict.appName}</span>
        </a>
        <div className="workspace-card">
          <span className="workspace-avatar" aria-hidden="true">{session.workspace.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <span className="field-hint">{dict.identity.personalWorkspace}</span>
            <strong title={session.workspace.name}>{session.workspace.name}</strong>
          </div>
        </div>
        <AppNav dict={dict} />
        <div className="sidebar-footer">
          {session.user.isSystemAdmin ? (
            <a href="/ops" className="admin-link" title={dict.settings.admin}>
              <Icon name="admin" />
              <span>{dict.settings.admin}</span>
            </a>
          ) : null}
          <div className="sidebar-user">
            <span className="user-avatar" aria-hidden="true">{session.user.displayName.slice(0, 1).toUpperCase()}</span>
            <div className="sidebar-identity">
              <span className="user-chip" data-testid="current-user" title={session.user.displayName}>{session.user.displayName}</span>
              <span className="sidebar-email" title={session.user.email}>{session.user.email}</span>
            </div>
            <LogoutButton dict={dict} />
          </div>
        </div>
      </aside>
      <div className="app-workspace">
        <header className="app-header">
          <span className="workspace-caption"><Icon name="recording" size={18} />{dict.appName}</span>
          <div className="header-actions">
            <NotificationCenter dict={dict} />
            <LanguageSwitch dict={dict} current={locale} />
            <ThemeSwitch dict={dict} current={theme as ThemePreference} />
          </div>
        </header>
        <main id="main-content" className="app-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
