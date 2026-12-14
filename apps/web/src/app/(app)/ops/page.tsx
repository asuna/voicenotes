import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { UserAdministration, type AdminUserDto } from '@/components/UserAdministration';
import { AuditLog } from '@/components/AuditLog';
import { LogsPanel } from '@/components/LogsPanel';
import { ProviderSettings, type ProviderConfigMetaDto } from '@/components/ProviderSettings';
import { GoogleOAuthSettings, type GoogleOAuthDto } from '@/components/GoogleOAuthSettings';
import { PageTabs } from '@/components/PageTabs';
import { ProviderDiagnostics, type ProviderDebugDto } from '@/components/ProviderDiagnostics';

export const metadata = { title: 'System administration' };

/** Keep the tab ids on the server: a 'use client' module's exports are client
 *  references here, not usable values. */
const OPS_TAB_IDS = ['users', 'providers', 'audit', 'logs', 'system'] as const;
type OpsTab = (typeof OPS_TAB_IDS)[number];

interface OpsHealth {
  status: string;
  checks: { database: boolean; redis: boolean; mediaStore: boolean };
  media: { recordings: number; totalBytes: number };
}

interface OpsProcessing {
  queueDepth: number;
  running: number;
  failed: Array<{
    stageId: string;
    stage: string;
    attempts: number;
    lastErrorCode: string | null;
    lastErrorSummary: string | null;
    provider: string | null;
    model: string | null;
  }>;
}

interface OpsUsage {
  voiceSessions: number;
  processingAttempts: number;
  audioSeconds: number;
}

interface ProviderConfigs {
  transcription: ProviderConfigMetaDto | null;
  transcriptionFallback: ProviderConfigMetaDto | null;
  summary: ProviderConfigMetaDto | null;
  summaryFallback: ProviderConfigMetaDto | null;
  embedding: ProviderConfigMetaDto | null;
}

/**
 * Instance administration, grouped into tabs (users / providers / audit /
 * system) so the page stops stacking every panel at once. Processing providers
 * live here rather than in Settings: they are instance-wide configuration that
 * belongs to the System Administrator. The active tab lives in ?tab=, and only
 * that tab's panels are fetched and rendered.
 */
export default async function OpsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const dict = await getDictionary();
  const locale = await getLocale();
  const params = await searchParams;
  const activeTab: OpsTab = OPS_TAB_IDS.includes(params.tab as OpsTab)
    ? (params.tab as OpsTab)
    : 'users';

  // The registration policy doubles as the access check for the whole page, so
  // it is read on every tab: a non-administrator is redirected wherever they
  // deep-link to.
  const registrationRes = await apiFetch('/api/ops/registration');
  if (registrationRes?.status === 403) redirect('/home');
  const registration = registrationRes?.ok
    ? ((await registrationRes.json()) as { enabled: boolean })
    : null;

  const [
    usersRes,
    meRes,
    googleRes,
    healthRes,
    processingRes,
    usageRes,
    configsRes,
    providerDebugRes,
  ] = await Promise.all([
    activeTab === 'users' ? apiFetch('/api/ops/users') : null,
    activeTab === 'users' ? apiFetch('/api/auth/me') : null,
    activeTab === 'users' ? apiFetch('/api/ops/google-oauth') : null,
    activeTab === 'system' ? apiFetch('/api/ops/health') : null,
    activeTab === 'system' ? apiFetch('/api/ops/processing') : null,
    activeTab === 'system' ? apiFetch('/api/ops/usage') : null,
    activeTab === 'providers' ? apiFetch('/api/settings/provider-configs?scope=instance') : null,
    activeTab === 'system' ? apiFetch('/api/ops/provider-debug') : null,
  ]);
  const currentUserId = meRes?.ok
    ? ((await meRes.json()) as { user: { id: string } }).user.id
    : '';
  const users: AdminUserDto[] = usersRes?.ok
    ? ((await usersRes.json()) as { users: AdminUserDto[] }).users
    : [];
  const google: GoogleOAuthDto | null = googleRes?.ok
    ? ((await googleRes.json()) as GoogleOAuthDto)
    : null;
  const health: OpsHealth | null = healthRes?.ok ? ((await healthRes.json()) as OpsHealth) : null;
  const processing: OpsProcessing | null = processingRes?.ok
    ? ((await processingRes.json()) as OpsProcessing)
    : null;
  const usage: OpsUsage | null = usageRes?.ok ? ((await usageRes.json()) as OpsUsage) : null;
  const configs: ProviderConfigs = configsRes?.ok
    ? ((await configsRes.json()) as ProviderConfigs)
    : { transcription: null, transcriptionFallback: null, summary: null, summaryFallback: null, embedding: null };
  const providerDebug: ProviderDebugDto | null = providerDebugRes?.ok
    ? ((await providerDebugRes.json()) as ProviderDebugDto)
    : null;

  return (
    <div className="ops-page">
      <div className="page-heading"><h1 className="page-title">{dict.settings.admin}</h1></div>
      <PageTabs
        value={activeTab}
        path="/ops"
        testIdPrefix="ops"
        tabs={[
          { id: 'users', label: dict.ops.users },
          { id: 'providers', label: dict.providers.title },
          { id: 'audit', label: dict.audit.title },
          { id: 'logs', label: dict.ops.logs },
          { id: 'system', label: dict.ops.system },
        ]}
      >
        {activeTab === 'users' ? (
          registration && usersRes?.ok ? (
            <div className="ops-tab-stack">
              <UserAdministration
                dict={dict}
                locale={locale}
                initialUsers={users}
                currentUserId={currentUserId}
                initialRegistrationEnabled={registration.enabled}
              />
              {google ? <GoogleOAuthSettings dict={dict} initial={google} /> : null}
            </div>
          ) : <p className="error-banner" role="alert">{dict.errors.fallback}</p>
        ) : null}
        {activeTab === 'providers' ? (
          configsRes?.ok ? (
            <ProviderSettings dict={dict} initial={configs} />
          ) : (
            <p className="error-banner" role="alert">{dict.errors.fallback}</p>
          )
        ) : null}
        {activeTab === 'audit' ? <AuditLog dict={dict} locale={locale} /> : null}
        {activeTab === 'logs' ? <LogsPanel dict={dict} locale={locale} /> : null}
        {activeTab === 'system' ? (
          <div className="ops-grid">
            <section className="content-panel">
              <h2 className="section-title">{dict.ops.health}</h2>
              {health ? (
                <dl className="kv-list">
                  <dt>PostgreSQL</dt>
                  <dd>{health.checks.database ? '✓' : '✗'}</dd>
                  <dt>Redis</dt>
                  <dd>{health.checks.redis ? '✓' : '✗'}</dd>
                  <dt>MediaStore</dt>
                  <dd>{health.checks.mediaStore ? '✓' : '✗'}</dd>
                  <dt>{dict.ops.recordings}</dt>
                  <dd>
                    {health.media.recordings} ({Math.ceil(health.media.totalBytes / 1024 / 1024)} MB)
                  </dd>
                </dl>
              ) : null}
            </section>
            <section className="content-panel">
              <h2 className="section-title">{dict.ops.usage}</h2>
              {usage ? (
                <dl className="kv-list">
                  <dt>{dict.sessions.title}</dt>
                  <dd>{usage.voiceSessions}</dd>
                  <dt>attempts</dt>
                  <dd>{usage.processingAttempts}</dd>
                  <dt>audio</dt>
                  <dd>{usage.audioSeconds}s</dd>
                </dl>
              ) : null}
            </section>
            <section className="content-panel ops-queue">
              <h2 className="section-title">{dict.ops.queue}</h2>
              {processing ? (
                <>
                  <p className="field-hint">
                    queue: {processing.queueDepth} · running: {processing.running} · failed:{' '}
                    {processing.failed.length}
                  </p>
                  {processing.failed.length > 0 ? (
                    <ul className="todo-list">
                      {processing.failed.map((stage) => (
                        <li key={stage.stageId}>
                          <span>
                            {stage.stage} · {stage.provider}/{stage.model} · {stage.lastErrorCode}
                          </span>
                          <span className="session-meta">{stage.lastErrorSummary}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </section>
            {providerDebug ? <ProviderDiagnostics dict={dict} initial={providerDebug} /> : null}
          </div>
        ) : null}
      </PageTabs>
    </div>
  );
}
