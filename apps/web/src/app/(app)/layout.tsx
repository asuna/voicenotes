import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import type { ThemePreference } from '@/lib/i18n';
import { AppSidebar } from '@/components/app-sidebar';
import { SidebarProvider } from '@/components/sidebar-context';
import { UpdateNotifier } from '@/components/update-notifier';
import { ShellHeader } from '@/components/shell-header';
import { Toaster } from '@/components/Toaster';
import { NotificationToasts } from '@/components/NotificationToasts';
import { MainPane } from '@/components/main-pane';

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
  workspaces: Array<{
    id: string;
    name: string;
    kind: string;
    role: string;
    memberCount: number;
  }>;
}

/**
 * Authenticated workspace shell: collapsible sidebar (overlay drawer below
 * md) + route-aware main pane. Server-validated on every navigation; the
 * active workspace comes from the vn_ws cookie forwarded as x-workspace-id,
 * so a switch is just a cookie write + router.refresh().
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
          locale={locale}
          user={{
            displayName: session.user.displayName,
            email: session.user.email,
            isSystemAdmin: session.user.isSystemAdmin,
          }}
          workspaces={session.workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            kind: workspace.kind === 'team' ? 'team' : 'personal',
            role: workspace.role,
            memberCount: workspace.memberCount,
          }))}
          activeWorkspaceId={session.workspace.id}
        />
        <UpdateNotifier dict={dict} />
        <Toaster />
        <NotificationToasts dict={dict} />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col md:h-dvh">
          <ShellHeader dict={dict} locale={locale} theme={theme as ThemePreference} />
          <MainPane>{children}</MainPane>
        </div>
      </div>
    </SidebarProvider>
  );
}
