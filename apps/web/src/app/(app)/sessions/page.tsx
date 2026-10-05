import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';

export const metadata = { title: 'Voice Sessions' };

interface SessionListItem {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  mediaFormat: string;
  sizeBytes: number;
  status: string;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default async function SessionsPage() {
  const dict = await getDictionary();
  const response = await apiFetch('/api/sessions');
  const sessions: SessionListItem[] = response?.ok
    ? ((await response.json()) as { sessions: SessionListItem[] }).sessions
    : [];

  return (
    <>
      <h1 className="page-title">{dict.sessions.title}</h1>
      {sessions.length === 0 ? (
        <p className="empty-state">{dict.sessions.empty}</p>
      ) : (
        <ul className="session-list">
          {sessions.map((session) => (
            <li key={session.id}>
              <a href={`/sessions/${session.id}`}>{session.title}</a>
              <span className="session-meta">
                {new Date(session.createdAt).toLocaleString()} · {formatDuration(session.durationMs)} ·{' '}
                {session.mediaFormat.toUpperCase()} ·{' '}
                <span className={`status-chip status-${session.status}`}>
                  {dict.sessions.statusLabels[session.status] ?? session.status}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
