import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { ProviderSettings, type ProviderConfigMetaDto } from '@/components/ProviderSettings';
import { WorkspaceMembers } from '@/components/WorkspaceMembers';
import { HotwordSettings } from '@/components/HotwordSettings';

export const metadata = { title: 'Settings' };

interface SettingsPayload {
  transcription: ProviderConfigMetaDto | null;
  summary: ProviderConfigMetaDto | null;
}

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
}

export default async function SettingsPage() {
  const dict = await getDictionary();
  const meResponse = await apiFetch('/api/auth/me');
  const session = meResponse?.ok ? ((await meResponse.json()) as SessionPayload) : null;
  const configsResponse = session?.user.isSystemAdmin
    ? await apiFetch('/api/settings/provider-configs?scope=instance')
    : null;
  const configs: SettingsPayload = configsResponse?.ok
    ? ((await configsResponse.json()) as SettingsPayload)
    : { transcription: null, summary: null };
  // Workspace-scoped: read the active workspace's list on the server so a
  // workspace switch cannot leave the panel showing (or saving) another
  // workspace's terms.
  const hotwordsResponse = session ? await apiFetch('/api/workspace/hotwords') : null;
  const hotwords = hotwordsResponse?.ok
    ? ((await hotwordsResponse.json()) as { hotwords: string }).hotwords
    : '';

  return (
    <div className="settings-page">
      <div className="page-heading"><h1 className="page-title">{dict.settings.title}</h1></div>
      <section className="content-panel account-panel" aria-labelledby="account-title">
        <h2 id="account-title" className="section-title">{dict.settings.account}</h2>
        {session ? (
          <dl className="kv-list">
            <dt>{dict.init.displayName}</dt>
            <dd>{session.user.displayName}</dd>
            <dt>{dict.init.email}</dt>
            <dd>{session.user.email}</dd>
            <dt>{dict.identity.personalWorkspace}</dt>
            <dd>{session.workspace.name}</dd>
          </dl>
        ) : null}
        <p className="page-description">{dict.identity.isolationHint}</p>
      </section>
      {session ? <WorkspaceMembers dict={dict} workspaceId={session.workspace.id} currentUserId={session.user.id} /> : null}
      {session ? (
        <HotwordSettings
          key={session.workspace.id}
          dict={dict}
          workspaceId={session.workspace.id}
          initialHotwords={hotwords}
          canManage={session.workspace.role === 'owner' || session.workspace.role === 'admin'}
        />
      ) : null}
      {session?.user.isSystemAdmin ? <ProviderSettings dict={dict} initial={configs} /> : (
        <section className="content-panel" aria-labelledby="provider-info-title">
          <h2 id="provider-info-title" className="section-title">{dict.providers.title}</h2>
          <p className="page-description">{dict.identity.providerHint}</p>
        </section>
      )}
    </div>
  );
}
