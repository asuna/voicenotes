import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Voice Session' };

interface SessionDetail {
  session: {
    id: string;
    title: string;
    createdAt: string;
    transcriptLanguage: string;
    speakerMode: string;
    expectedSpeakers: number | null;
    noteLanguage: string | null;
    autoNote: boolean;
    status: string;
  };
  recording: {
    id: string;
    originalFilename: string;
    mediaFormat: string;
    sizeBytes: number;
    durationMs: number;
    createdAt: string;
  };
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default async function SessionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dict = await getDictionary();
  const response = await apiFetch(`/api/sessions/${id}`);
  if (!response?.ok) {
    notFound();
  }
  const detail = (await response.json()) as SessionDetail;

  return (
    <>
      <h1 className="page-title">{detail.session.title}</h1>
      <p className="field-hint">
        <span className={`status-chip status-${detail.session.status}`}>
          {dict.sessions.statusLabels[detail.session.status] ?? detail.session.status}
        </span>
      </p>

      <h2 className="section-title">{dict.sessions.recording}</h2>
      <dl className="kv-list">
        <dt>{dict.init.displayName}</dt>
        <dd>{detail.recording.originalFilename}</dd>
        <dt>{dict.sessions.duration}</dt>
        <dd>{formatDuration(detail.recording.durationMs)}</dd>
        <dt>{dict.sessions.size}</dt>
        <dd>{Math.ceil(detail.recording.sizeBytes / 1024)} KB · {detail.recording.mediaFormat.toUpperCase()}</dd>
        <dt> </dt>
        <dd>{new Date(detail.recording.createdAt).toLocaleString()}</dd>
      </dl>

      <h2 className="section-title">{dict.sessions.processingSettings}</h2>
      <dl className="kv-list">
        <dt>{dict.home.transcriptLanguage}</dt>
        <dd>{detail.session.transcriptLanguage === 'auto' ? dict.home.languageAuto : detail.session.transcriptLanguage}</dd>
        <dt>{dict.home.speakerMode}</dt>
        <dd>
          {detail.session.speakerMode === 'auto'
            ? dict.home.speakerAuto
            : detail.session.speakerMode === 'on'
              ? dict.home.speakerOn
              : dict.home.speakerOff}
          {detail.session.expectedSpeakers !== null ? ` (${detail.session.expectedSpeakers})` : ''}
        </dd>
        <dt>{dict.home.noteLanguage}</dt>
        <dd>{detail.session.noteLanguage ?? dict.home.noteLanguageNone}</dd>
        <dt>{dict.home.autoNote}</dt>
        <dd>{detail.session.autoNote ? dict.home.speakerOn : dict.home.speakerOff}</dd>
      </dl>

      <h2 className="section-title">Transcript</h2>
      <p className="empty-state">{dict.sessions.transcriptPending}</p>
    </>
  );
}
