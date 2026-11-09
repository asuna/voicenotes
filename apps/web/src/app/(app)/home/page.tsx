import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { LoopbackRecorder } from '@/components/LoopbackRecorder';
import { UploadForm } from '@/components/UploadForm';
import { Icon } from '@/components/Icon';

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
    <div className="home-page">
      <div className="page-heading home-heading">
        <div>
          <p className="eyebrow">VoiceNotes</p>
          <h1 className="page-title">{dict.home.title}</h1>
          <p className="page-description">{dict.tagline}</p>
        </div>
        <a className="btn" href="/sessions">{dict.sessions.title}<Icon name="forward" size={16} /></a>
      </div>
      <div className="home-grid">
        <div className="home-capture">
          <section className="hero-card upload-card">
            <UploadForm dict={dict} effectiveTranscription={effective.transcription} />
          </section>
          <section className="hero-card loopback-card">
            <LoopbackRecorder dict={dict} effectiveTranscription={effective.transcription} />
          </section>
        </div>
        <section className="recent-panel" aria-labelledby="recent-title">
          <div className="section-heading">
            <h2 id="recent-title" className="section-title">{dict.home.recent}</h2>
            <a href="/sessions" className="text-link">{dict.sessions.title} <Icon name="forward" size={16} /></a>
          </div>
          {sessions.length === 0 ? (
            <p className="empty-state"><Icon name="recording" size={30} />{dict.home.empty}</p>
          ) : (
            <ul className="session-list">
              {sessions.slice(0, 6).map((session) => (
                <li key={session.id}>
                  <a className="session-link" href={`/sessions/${session.id}`}>
                    <span className="session-icon" aria-hidden="true"><Icon name="recording" size={22} /></span>
                    <span className="session-summary">
                      <strong>{session.title}</strong>
                      <span className="session-meta">{new Date(session.createdAt).toLocaleString()}</span>
                    </span>
                    <span className={`status-chip status-${session.status}`}>
                      {dict.sessions.statusLabels[session.status] ?? session.status}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
    );
}
