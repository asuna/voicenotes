import { apiFetch } from '@/lib/api-server';
import { AutoRefresh } from '@/components/AutoRefresh';
import { getDictionary } from '@/lib/prefs';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Voice Session' };

interface TranscriptSegmentDto {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
}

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
  stages: Array<{
    stage: 'transcription' | 'summary';
    status: string;
    attempts: number;
    lastErrorCode: string | null;
    lastErrorSummary: string | null;
    provider: string | null;
    model: string | null;
  }>;
  transcript: {
    id: string;
    language: string;
    revision: number;
    provider: string;
    model: string;
    segments: TranscriptSegmentDto[];
  } | null;
  recording: {
    id: string;
    originalFilename: string;
    mediaFormat: string;
    sizeBytes: number;
    durationMs: number;
    createdAt: string;
  };
}

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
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
  const statusLabel = dict.sessions.statusLabels[detail.session.status] ?? detail.session.status;
  const transcriptionStage = detail.stages.find((stage) => stage.stage === 'transcription');

  return (
    <>
      <AutoRefresh status={detail.session.status} />
      <h1 className="page-title">{detail.session.title}</h1>
      <p className="field-hint">
        <span className={`status-chip status-${detail.session.status}`} data-testid="session-status">
          {statusLabel}
        </span>
      </p>

      {detail.session.status === 'transcription_failed' && transcriptionStage ? (
        <div className="error-banner" role="alert" data-testid="stage-error">
          <strong>
            {dict.processing.stageFailed} ({transcriptionStage.lastErrorCode})
          </strong>
          <br />
          {transcriptionStage.lastErrorSummary}
          <br />
          <span className="field-hint">
            {dict.processing.providerUsed}: {transcriptionStage.provider} / {transcriptionStage.model}
          </span>
        </div>
      ) : null}

      <h2 className="section-title">{dict.sessions.recording}</h2>
      <dl className="kv-list">
        <dt>{dict.init.displayName}</dt>
        <dd>{detail.recording.originalFilename}</dd>
        <dt>{dict.sessions.duration}</dt>
        <dd>{formatTime(detail.recording.durationMs)}</dd>
        <dt>{dict.sessions.size}</dt>
        <dd>
          {Math.ceil(detail.recording.sizeBytes / 1024)} KB · {detail.recording.mediaFormat.toUpperCase()}
        </dd>
      </dl>

      <h2 className="section-title">{dict.sessions.processingSettings}</h2>
      <dl className="kv-list">
        <dt>{dict.home.transcriptLanguage}</dt>
        <dd>
          {detail.session.transcriptLanguage === 'auto'
            ? dict.home.languageAuto
            : detail.session.transcriptLanguage}
        </dd>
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
      </dl>

      <h2 className="section-title">Transcript</h2>
      {detail.transcript ? (
        <div data-testid="transcript">
          <p className="field-hint">
            {detail.transcript.provider} / {detail.transcript.model} ·{' '}
            {dict.processing.detectedLanguage}: {detail.transcript.language}
          </p>
          <ol className="transcript-list">
            {detail.transcript.segments.map((segment) => (
              <li key={segment.id}>
                <span className="transcript-time">{formatTime(segment.startMs)}</span>
                <span className="transcript-speaker">{segment.speaker ?? '—'}</span>
                <span>{segment.text}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="empty-state">
          {detail.session.status === 'transcribing' || detail.session.status === 'queued_transcription'
            ? dict.processing.transcribing
            : dict.sessions.transcriptPending}
        </p>
      )}
    </>
  );
}
