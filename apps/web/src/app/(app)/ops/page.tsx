import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { UserAdministration, type AdminUserDto } from '@/components/UserAdministration';
import { AuditLog } from '@/components/AuditLog';

export const metadata = { title: 'System administration' };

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

export default async function OpsPage() {
  const dict = await getDictionary();
  const [healthRes, processingRes, usageRes, usersRes, registrationRes] = await Promise.all([
    apiFetch('/api/ops/health'),
    apiFetch('/api/ops/processing'),
    apiFetch('/api/ops/usage'),
    apiFetch('/api/ops/users'),
    apiFetch('/api/ops/registration'),
  ]);
  if (registrationRes?.status === 403) redirect('/home');
  const health: OpsHealth | null = healthRes?.ok ? ((await healthRes.json()) as OpsHealth) : null;
  const processing: OpsProcessing | null = processingRes?.ok
    ? ((await processingRes.json()) as OpsProcessing)
    : null;
  const usage: OpsUsage | null = usageRes?.ok ? ((await usageRes.json()) as OpsUsage) : null;
  const users: AdminUserDto[] = usersRes?.ok ? ((await usersRes.json()) as { users: AdminUserDto[] }).users : [];
  const registration = registrationRes?.ok ? ((await registrationRes.json()) as { enabled: boolean }) : null;

  return (
    <div className="ops-page">
      <div className="page-heading"><h1 className="page-title">{dict.settings.admin}</h1></div>
      {registration && usersRes?.ok ? (
        <UserAdministration dict={dict} locale={await getLocale()} initialUsers={users} initialRegistrationEnabled={registration.enabled} />
      ) : <p className="error-banner" role="alert">{dict.errors.fallback}</p>}
      <AuditLog dict={dict} locale={await getLocale()} />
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
      </div>
    </div>
  );
}
