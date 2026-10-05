import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { UploadForm } from '@/components/UploadForm';

export const metadata = { title: 'Home' };

interface SessionListItem {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  status: string;
}

export default async function HomePage() {
  const dict = await getDictionary();
  const [effectiveResponse, sessionsResponse] = await Promise.all([
    apiFetch('/api/settings/effective'),
    apiFetch('/api/sessions'),
  ]);
  const effective = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as {
        transcription: { provider: string; model: string } | null;
      })
    : { transcription: null };
  const sessions = sessionsResponse?.ok
    ? ((await sessionsResponse.json()) as { sessions: SessionListItem[] }).sessions
    : [];

  return (
    <>
      <h1 className="page-title">{dict.home.title}</h1>
      <section className="hero-card" style={{ textAlign: 'left' }}>
        <UploadForm dict={dict} effectiveTranscription={effective.transcription} />
      </section>
      <h2 className="section-title">{dict.home.recent}</h2>
      {sessions.length === 0 ? (
        <p className="empty-state">{dict.home.empty}</p>
      ) : (
        <ul className="session-list">
          {sessions.slice(0, 5).map((session) => (
            <li key={session.id}>
              <a href={`/sessions/${session.id}`}>{session.title}</a>
              <span className="session-meta">
                {new Date(session.createdAt).toLocaleString()} ·{' '}
                {dict.sessions.statusLabels[session.status] ?? session.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
