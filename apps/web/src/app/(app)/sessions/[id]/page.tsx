import { apiFetch } from '@/lib/api-server';
import { AutoRefresh } from '@/components/AutoRefresh';
import { TranscriptPlayer } from '@/components/TranscriptPlayer';
import { SessionTags } from '@/components/SessionTags';
import { StageControls } from '@/components/StageControls';
import { NoteEditor } from '@/components/NoteEditor';
import { SessionTitleEditor } from '@/components/SessionTitleEditor';
import { TranscriptEditBar, SegmentEditControls } from '@/components/TranscriptEdit';
import { getDictionary } from '@/lib/prefs';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Voice Session' };

interface TranscriptSegmentDto {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  speakerId: string | null;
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
  staleNote: boolean;
  transcript: {
    id: string;
    language: string;
    revision: number;
    provider: string;
    model: string;
    segments: TranscriptSegmentDto[];
  } | null;
  actionItems: Array<{
    id: string;
    text: string;
    dueDate: string;
    completed: boolean;
    assigneeName: string | null;
  }>;
  note: {
    id: string;
    title: string;
    blocks: Array<{ type: string; text: string; level?: number }>;
    markdown: string;
    version: number;
    generatedFromTranscriptRevision: number | null;
    provider: string | null;
    model: string | null;
  } | null;
  tags: Array<{ id: string; name: string }>;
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
  const tagsResponse = await apiFetch(`/api/sessions/${id}/tags`);
  const sessionTagIds = tagsResponse?.ok
    ? ((await tagsResponse.json()) as { tags: Array<{ id: string }> }).tags.map((tag) => tag.id)
    : [];
  const allTagsResponse = await apiFetch('/api/tags');
  const allTags = allTagsResponse?.ok
    ? ((await allTagsResponse.json()) as { tags: Array<{ id: string; name: string }> }).tags
    : [];
  const effectiveResponse = await apiFetch('/api/settings/effective');
  const effective = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as { transcription: { provider: string; model: string } | null })
    : { transcription: null };
  const failed =
    transcriptionStage?.status === 'failed'
      ? {
          code: transcriptionStage.lastErrorCode ?? 'unknown',
          summary: transcriptionStage.lastErrorSummary ?? '',
          provider: transcriptionStage.provider,
          model: transcriptionStage.model,
        }
      : null;
  const running =
    detail.session.status === 'queued_transcription' || detail.session.status === 'transcribing';

  return (
    <div className="session-page">
      <AutoRefresh status={detail.session.status} />
      {detail.staleNote ? (
        <div className="error-banner" role="status" data-testid="stale-note">
          {dict.transcriptEdit.staleNote} {dict.transcriptEdit.regenerateNoteHint}
        </div>
      ) : null}
      <header className="session-heading">
        <a className="back-link" href="/sessions">← {dict.sessions.title}</a>
        <SessionTitleEditor
          dict={dict}
          sessionId={detail.session.id}
          initialTitle={detail.session.title}
          status={detail.session.status}
          statusLabel={statusLabel}
        />
        <SessionTags dict={dict} sessionId={detail.session.id} allTags={allTags} currentTagIds={sessionTagIds} />
      </header>

      <div className="session-layout">
        <div className="session-content">
          <details open className="content-panel content-disclosure note-panel" data-testid="note-disclosure">
            <summary className="disclosure-summary">
              <span>
                <span className="eyebrow">{dict.sessions.title}</span>
                <span className="disclosure-title">{dict.note.title}</span>
              </span>
              <span className="disclosure-indicator" aria-hidden="true" />
            </summary>
            {detail.note ? (
              <NoteEditor dict={dict} sessionId={detail.session.id} initial={detail.note} />
            ) : (
              <p className="empty-state" data-testid="note-empty">
                {detail.session.status === 'generating_note' || detail.session.status === 'queued_note'
                  ? dict.note.generating
                  : dict.note.empty}
              </p>
            )}
          </details>
          <details open className="content-panel content-disclosure transcript-panel" data-testid="transcript-disclosure">
            <summary className="disclosure-summary">
              <span>
                <span className="eyebrow">{dict.sessions.recording}</span>
                <span className="disclosure-title">Transcript</span>
              </span>
              <span className="disclosure-indicator" aria-hidden="true" />
            </summary>
            {detail.transcript ? (
              <>
                <p className="field-hint transcript-provider">
                  {detail.transcript.provider} / {detail.transcript.model} · {dict.processing.detectedLanguage}: {detail.transcript.language}
                </p>
                <TranscriptPlayer
                  dict={dict}
                  sessionId={detail.session.id}
                  mediaFormat={detail.recording.mediaFormat}
                  durationMs={detail.recording.durationMs}
                  initialRevision={detail.transcript.revision}
                  initialSegments={detail.transcript.segments}
                />
              </>
            ) : (
              <p className="empty-state">
                {detail.session.status === 'transcribing' || detail.session.status === 'queued_transcription'
                  ? dict.processing.transcribing
                  : dict.sessions.transcriptPending}
              </p>
            )}
          </details>

          {detail.actionItems.length > 0 ? (
            <section className="content-panel action-items-panel" aria-labelledby="action-items-title">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">{dict.sessions.title}</p>
                  <h2 id="action-items-title" className="section-title">{dict.todos.title}</h2>
                </div>
                <span className="item-count">{detail.actionItems.length}</span>
              </div>
              <ul className="todo-list" data-testid="session-action-items">
                {detail.actionItems.map((item) => (
                  <li key={item.id} className={item.completed ? 'todo done' : 'todo'}>
                    <input type="checkbox" checked={item.completed} readOnly aria-label={item.text} />
                    <span className={item.completed ? 'todo-text done' : 'todo-text'}>{item.text}</span>
                    {item.dueDate ? <span className="session-meta">{dict.todos.due}: {item.dueDate}</span> : null}
                    {item.assigneeName ? <span className="session-meta">@{item.assigneeName}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

        </div>

        <aside className="session-sidebar">
          <section className="content-panel stage-panel">
            <h2 className="sidebar-title">{dict.sessions.processingSettings}</h2>
            <StageControls
              dict={dict}
              sessionId={detail.session.id}
              failed={failed}
              running={running}
              effectiveProvider={effective.transcription}
            />
          </section>
          <section className="content-panel metadata-panel">
            <h2 className="sidebar-title">{dict.sessions.recording}</h2>
            <dl className="kv-list">
              <dt>{dict.init.displayName}</dt><dd>{detail.recording.originalFilename}</dd>
              <dt>{dict.sessions.duration}</dt><dd>{formatTime(detail.recording.durationMs)}</dd>
              <dt>{dict.sessions.size}</dt>
              <dd>{Math.ceil(detail.recording.sizeBytes / 1024)} KB · {detail.recording.mediaFormat.toUpperCase()}</dd>
              <dt>{dict.home.transcriptLanguage}</dt>
              <dd>{detail.session.transcriptLanguage === 'auto' ? dict.home.languageAuto : detail.session.transcriptLanguage}</dd>
              <dt>{dict.home.speakerMode}</dt>
              <dd>
                {detail.session.speakerMode === 'auto' ? dict.home.speakerAuto : detail.session.speakerMode === 'on' ? dict.home.speakerOn : dict.home.speakerOff}
                {detail.session.expectedSpeakers !== null ? ` (${detail.session.expectedSpeakers})` : ''}
              </dd>
              <dt>{dict.home.noteLanguage}</dt><dd>{detail.session.noteLanguage ?? dict.home.noteLanguageNone}</dd>
            </dl>
          </section>
          {detail.note || detail.transcript ? (
            <section className="content-panel export-panel">
              <h2 className="sidebar-title">{dict.export.title}</h2>
              <p className="field-hint">{dict.export.hint}</p>
              <div className="export-links" data-testid="export-links">
                {detail.note ? <>
                  <a className="btn" href={`/api/sessions/${detail.session.id}/export/note.md`} download data-testid="export-note-md">{dict.export.noteMarkdown}</a>
                  <a className="btn" href={`/api/sessions/${detail.session.id}/export/note.pdf`} download data-testid="export-note-pdf">{dict.export.notePdf}</a>
                  <a className="btn" href={`/api/sessions/${detail.session.id}/export/note.docx`} download data-testid="export-note-docx">{dict.export.noteWord}</a>
                </> : null}
                {detail.transcript ? <a className="btn" href={`/api/sessions/${detail.session.id}/export/transcript.txt`} download data-testid="export-transcript-txt">{dict.export.transcriptText}</a> : null}
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
