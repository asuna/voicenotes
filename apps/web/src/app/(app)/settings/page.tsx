import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { ProviderSettings, type ProviderConfigMetaDto } from '@/components/ProviderSettings';
import { WorkspaceMembers } from '@/components/WorkspaceMembers';
import { HotwordSettings } from '@/components/HotwordSettings';
import { AskSettings } from '@/components/AskSettings';
import { PasswordChangeForm } from '@/components/PasswordChangeForm';
import { ApiTokens, type ApiTokenDto } from '@/components/ApiTokens';
import { SettingsTabs, type SettingsTab } from '@/components/SettingsTabs';

export const metadata = { title: 'Settings' };

/** Keep the tab ids on the server: a 'use client' module's exports are client
 *  references here, not usable values. */
const SETTINGS_TAB_IDS: SettingsTab[] = ['account', 'workspace', 'providers'];

interface SettingsPayload {
  transcription: ProviderConfigMetaDto | null;
  summary: ProviderConfigMetaDto | null;
  embedding: ProviderConfigMetaDto | null;
}

interface SessionPayload {
  user: { id: string; email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { id: string; name: string; kind: string; role: string };
}

/**
 * Settings are grouped into three tabs (account / workspace / providers) so the
 * page stops stacking every panel at once. The active tab lives in ?tab=, and
 * only that tab's panels are rendered.
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const dict = await getDictionary();
  const params = await searchParams;
  const activeTab: SettingsTab = SETTINGS_TAB_IDS.includes(params.tab as SettingsTab)
    ? (params.tab as SettingsTab)
    : 'account';
  const meResponse = await apiFetch('/api/auth/me');
  const session = meResponse?.ok ? ((await meResponse.json()) as SessionPayload) : null;
  const configsResponse = session?.user.isSystemAdmin
    ? await apiFetch('/api/settings/provider-configs?scope=instance')
    : null;
  const configs: SettingsPayload = configsResponse?.ok
    ? ((await configsResponse.json()) as SettingsPayload)
    : { transcription: null, summary: null, embedding: null };
  // Workspace-scoped: read the active workspace's list on the server so a
  // workspace switch cannot leave the panel showing (or saving) another
  // workspace's terms.
  const hotwordsResponse = session ? await apiFetch('/api/workspace/hotwords') : null;
  const hotwords = hotwordsResponse?.ok
    ? ((await hotwordsResponse.json()) as { hotwords: string }).hotwords
    : '';
  // Ask AI settings are workspace-scoped too: the retrieval mode and whether an
  // embedding provider resolves are read for the active workspace.
  const [askResponse, effectiveResponse] = session
    ? await Promise.all([apiFetch('/api/workspace/ask-settings'), apiFetch('/api/settings/effective')])
    : [null, null];
  const askRetrievalMode =
    askResponse?.ok && ((await askResponse.json()) as { retrievalMode?: string }).retrievalMode === 'vector'
      ? 'vector'
      : 'keyword';
  const embeddingConfigured = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as { embedding: unknown }).embedding !== null
    : false;
  // Account-scoped: the server renders the token list, so a reload always shows
  // the truth and the panel never has to guess what it may reveal.
  const tokensResponse = session ? await apiFetch('/api/settings/api-tokens') : null;
  const apiTokens = tokensResponse?.ok
    ? ((await tokensResponse.json()) as { tokens: ApiTokenDto[] }).tokens
    : [];

  return (
    <div className="settings-page">
      <div className="page-heading"><h1 className="page-title">{dict.settings.title}</h1></div>
      <SettingsTabs
        value={activeTab}
        tabs={[
          { id: 'account', label: dict.settings.tabAccount },
          { id: 'workspace', label: dict.settings.tabWorkspace },
          { id: 'providers', label: dict.settings.tabProviders },
        ]}
      >
        {activeTab === 'account' ? (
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
            <PasswordChangeForm dict={dict} />
            {session ? (
              <ApiTokens
                key={`tokens-${session.user.id}`}
                dict={dict}
                locale={session.user.locale === 'en' ? 'en' : 'zh'}
                initialTokens={apiTokens}
              />
            ) : null}
          </section>
        ) : null}
        {activeTab === 'workspace' && session ? (
          <>
            <WorkspaceMembers
              dict={dict}
              workspaceId={session.workspace.id}
              currentUserId={session.user.id}
            />
            <HotwordSettings
              key={session.workspace.id}
              dict={dict}
              workspaceId={session.workspace.id}
              initialHotwords={hotwords}
              canManage={session.workspace.role === 'owner' || session.workspace.role === 'admin'}
            />
            <AskSettings
              key={`ask-${session.workspace.id}`}
              dict={dict}
              workspaceId={session.workspace.id}
              initialMode={askRetrievalMode}
              embeddingConfigured={embeddingConfigured}
              canManage={session.workspace.role === 'owner' || session.workspace.role === 'admin'}
            />
          </>
        ) : null}
        {activeTab === 'providers' ? (
          session?.user.isSystemAdmin ? (
            <ProviderSettings dict={dict} initial={configs} />
          ) : (
            <section className="content-panel" aria-labelledby="provider-info-title">
              <h2 id="provider-info-title" className="section-title">{dict.providers.title}</h2>
              <p className="page-description">{dict.identity.providerHint}</p>
            </section>
          )
        ) : null}
      </SettingsTabs>
    </div>
  );
}
