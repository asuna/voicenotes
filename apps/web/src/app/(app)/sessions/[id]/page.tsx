import { apiFetch } from '@/lib/api-server';
import { AutoRefresh } from '@/components/AutoRefresh';
import { TranscriptPlayer } from '@/components/TranscriptPlayer';
import { SessionTags } from '@/components/SessionTags';
import { TranscriptSharePanel } from '@/components/TranscriptSharePanel';
import { StageControls } from '@/components/StageControls';
import { NoteEditor } from '@/components/NoteEditor';
import { NotePreviewControls } from '@/components/NotePreviewControls';
import { SessionTitleEditor } from '@/components/SessionTitleEditor';
import { DeleteSessionButton } from '@/components/DeleteSessionButton';
import { TranscriptEditBar } from '@/components/TranscriptEdit';
import { getDictionary } from '@/lib/prefs';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';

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
    purpose: 'current' | 'preview';
    status: string;
    attempts: number;
    lastErrorCode: string | null;
    lastErrorSummary: string | null;
    provider: string | null;
    model: string | null;
  }>;
  processingDurations: { transcriptionMs: number | null; noteMs: number | null };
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
  const summaryStage = detail.stages.find((stage) => stage.stage === 'summary' && stage.purpose === 'current');
  const retranscriptionBusy = running || summaryStage?.status === 'pending' || summaryStage?.status === 'running';

  return (
    <div className="session-page">
      <AutoRefresh status={detail.session.status} />
      {detail.staleNote ? (
        <div className="error-banner" role="status" data-testid="stale-note">
          {dict.transcriptEdit.staleNote} {dict.transcriptEdit.regenerateNoteHint}
        </div>
      ) : null}
      <header className="session-heading">
        <a className="back-link" href="/sessions"><Icon name="back" size={16} />{dict.sessions.title}</a>
        <SessionTitleEditor
          dict={dict}
          sessionId={detail.session.id}
          initialTitle={detail.session.title}
          status={detail.session.status}
          statusLabel={statusLabel}
        />
        <DeleteSessionButton dict={dict} sessionId={detail.session.id} />
        <SessionTags dict={dict} sessionId={detail.session.id} allTags={allTags} currentTagIds={sessionTagIds} />
      </header>

      <div className="session-layout">
        <div className="session-content">
          <details open className="content-panel content-disclosure note-panel" data-testid="note-disclosure">
            <summary className="disclosure-summary">
              <span>
                <span className="disclosure-title"><Icon name="note" />{dict.note.title}</span>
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
            {detail.transcript ? <NotePreviewControls dict={dict} sessionId={detail.session.id} /> : null}
          </details>
          <details open className="content-panel content-disclosure transcript-panel" data-testid="transcript-disclosure">
            <summary className="disclosure-summary">
              <span>
                <span className="disclosure-title"><Icon name="recording" />{dict.export.transcript}</span>
              </span>
              <span className="disclosure-indicator" aria-hidden="true" />
            </summary>
            {detail.transcript ? (
              <>
                <p className="field-hint transcript-provider">
                  {detail.transcript.provider} / {detail.transcript.model} · {dict.processing.detectedLanguage}: {detail.transcript.language}
                </p>
                <TranscriptEditBar
                  dict={dict}
                  sessionId={detail.session.id}
                  revision={detail.transcript.revision}
                  segments={detail.transcript.segments}
                />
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
          {detail.transcript ? <TranscriptSharePanel sessionId={detail.session.id} labels={dict.share} /> : null}

          {detail.actionItems.length > 0 ? (
            <section className="content-panel action-items-panel" aria-labelledby="action-items-title">
              <div className="section-heading">
                <div>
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
            <h2 className="sidebar-title"><Icon name="settings" size={18} />{dict.sessions.processingSettings}</h2>
            <StageControls
              dict={dict}
              sessionId={detail.session.id}
              failed={failed}
              running={running}
              effectiveProvider={effective.transcription}
              transcriptProvider={detail.transcript ? { provider: detail.transcript.provider, model: detail.transcript.model } : null}
              durations={detail.processingDurations}
              hasTranscript={detail.transcript !== null}
              retranscriptionBusy={retranscriptionBusy}
              transcriptionSettings={{
                transcriptLanguage: detail.session.transcriptLanguage as 'auto' | 'zh' | 'en',
                speakerMode: detail.session.speakerMode as 'auto' | 'on' | 'off',
                expectedSpeakers: detail.session.expectedSpeakers,
              }}
            />
          </section>
          <section className="content-panel metadata-panel">
            <h2 className="sidebar-title"><Icon name="recording" size={18} />{dict.sessions.recording}</h2>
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
              <h2 className="sidebar-title"><Icon name="download" size={18} />{dict.export.title}</h2>
              <p className="field-hint">{dict.export.hint}</p>
              <details className="export-options" data-testid="export-options">
                <summary className="btn">{dict.export.choose}</summary>
                <form action={`/api/sessions/${detail.session.id}/export`} method="get" className="export-form">
                  <label className="field">
                    <span>{dict.export.format}</span>
                    <select name="format" defaultValue="md" data-testid="export-format">
                      <option value="md">{dict.export.markdown}</option>
                      <option value="txt">{dict.export.plainText}</option>
                      <option value="pdf">{dict.export.pdf}</option>
                      <option value="docx">{dict.export.word}</option>
                      <option value="srt">{dict.export.srt}</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>{dict.export.content}</span>
                    <select name="content" defaultValue={detail.note && detail.transcript ? 'both' : detail.note ? 'note' : 'transcript'} data-testid="export-content">
                      {detail.note ? <option value="note">{dict.export.note}</option> : null}
                      {detail.transcript ? <option value="transcript">{dict.export.transcript}</option> : null}
                      {detail.note && detail.transcript ? <option value="both">{dict.export.both}</option> : null}
                    </select>
                  </label>
                  {detail.transcript ? (
                    <label className="export-timestamp-option">
                      <input type="checkbox" name="timestamps" value="1" defaultChecked />
                      <span>{dict.export.timestamps}</span>
                    </label>
                  ) : null}
                  <button className="btn btn-primary" type="submit" data-testid="export-submit">{dict.export.download}</button>
                </form>
              </details>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
