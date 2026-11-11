import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import type { ThemePreference } from '@/lib/i18n';
import { AppSidebar } from '@/components/app-sidebar';
import { SidebarProvider } from '@/components/sidebar-context';
import { UpdateNotifier } from '@/components/update-notifier';
import { ShellHeader } from '@/components/shell-header';
import { MainPane } from '@/components/main-pane';

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
}

/**
 * Authenticated workspace shell: collapsible sidebar (overlay drawer below
 * md) + route-aware main pane. Server-validated on every navigation; there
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
    <SidebarProvider>
      <div className="flex flex-col md:flex-row h-dvh overflow-hidden">
        <AppSidebar
          dict={dict}
          user={{
            displayName: session.user.displayName,
            email: session.user.email,
            isSystemAdmin: session.user.isSystemAdmin,
          }}
          workspaceName={session.workspace.name}
        />
        <UpdateNotifier dict={dict} />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col md:h-dvh">
          <ShellHeader dict={dict} locale={locale} theme={theme as ThemePreference} />
          <MainPane>{children}</MainPane>
        </div>
      </div>
    </SidebarProvider>
  );
}
