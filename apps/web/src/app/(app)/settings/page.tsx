import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';

export const metadata = { title: 'Settings' };

interface SessionPayload {
  user: { email: string; displayName: string; locale: string; isSystemAdmin: boolean };
  workspace: { name: string; kind: string; role: string };
}

export default async function SettingsPage() {
  const dict = await getDictionary();
  const meResponse = await apiFetch('/api/auth/me');
  const session = meResponse?.ok ? ((await meResponse.json()) as SessionPayload) : null;

  return (
    <>
      <h1 className="page-title">{dict.settings.title}</h1>
      <h2 className="section-title">{dict.settings.account}</h2>
      {session ? (
        <dl className="kv-list">
          <dt>{dict.init.displayName}</dt>
          <dd>{session.user.displayName}</dd>
          <dt>{dict.init.email}</dt>
          <dd>{session.user.email}</dd>
          <dt>{dict.settings.workspace}</dt>
          <dd>
            {session.workspace.name} ({session.workspace.kind}/{session.workspace.role})
          </dd>
        </dl>
      ) : null}
      <h2 className="section-title">{dict.settings.appearance}</h2>
      <p className="empty-state">{dict.theme.label}: header controls</p>
    </>
  );
}
