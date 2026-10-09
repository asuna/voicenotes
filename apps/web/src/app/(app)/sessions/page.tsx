import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { SessionsFilterBar } from '@/components/SessionsFilterBar';
import { Icon } from '@/components/Icon';
import { DeleteSessionButton } from '@/components/DeleteSessionButton';
import { QuickShareButton } from '@/components/QuickShareButton';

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

export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tagId?: string; dateFrom?: string; dateTo?: string }>;
}) {
  const dict = await getDictionary();
  const filters = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  const tagsResponse = await apiFetch('/api/tags');
  const tagList = tagsResponse?.ok
    ? ((await tagsResponse.json()) as { tags: Array<{ id: string; name: string }> }).tags
    : [];
  const response = await apiFetch(`/api/sessions${query ? `?${query}` : ''}`);
  const sessions: SessionListItem[] = response?.ok
    ? ((await response.json()) as { sessions: SessionListItem[] }).sessions
    : [];

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">VoiceNotes</p>
          <h1 className="page-title">{dict.sessions.title}</h1>
        </div>
        <a className="btn btn-primary" href="/home"><Icon name="plus" size={18} />{dict.home.title}</a>
      </div>
      <section className="content-panel library-panel" aria-label={dict.sessions.title}>
      <SessionsFilterBar dict={dict} tags={tagList} current={filters} />
      {sessions.length === 0 ? (
        <p className="empty-state"><Icon name="recording" size={30} />{dict.sessions.empty}</p>
      ) : (
        <ul className="session-list">
          {sessions.map((session) => (
            <li key={session.id} className="session-list-item">
              <a className="session-link" href={`/sessions/${session.id}`}>
                <span className="session-icon" aria-hidden="true"><Icon name="recording" size={22} /></span>
                <span className="session-summary">
                  <strong>{session.title}</strong>
                  <span className="session-meta">
                    {new Date(session.createdAt).toLocaleString()} · {formatDuration(session.durationMs)} ·{' '}
                    {session.mediaFormat.toUpperCase()}
                  </span>
                </span>
                <span className={`status-chip status-${session.status}`}>
                  {dict.sessions.statusLabels[session.status] ?? session.status}
                </span>
                <span className="session-arrow" aria-hidden="true"><Icon name="forward" size={16} /></span>
              </a>
              <div className="session-row-actions">
                <QuickShareButton dict={dict} sessionId={session.id} />
                <DeleteSessionButton dict={dict} sessionId={session.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
      </section>
    </>
  );
}
