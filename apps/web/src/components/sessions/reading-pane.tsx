import Link from 'next/link';
import { AutoRefresh } from '@/components/AutoRefresh';
import { TranscriptPlayer } from '@/components/TranscriptPlayer';
import { SessionTags } from '@/components/SessionTags';
import { TranscriptSharePanel } from '@/components/TranscriptSharePanel';
import { StageControls } from '@/components/StageControls';
import { NoteEditor } from '@/components/NoteEditor';
import { NotePreviewControls } from '@/components/NotePreviewControls';
import { SessionTitleEditor } from '@/components/SessionTitleEditor';
import { DeleteSessionButton } from '@/components/DeleteSessionButton';
import { MoveSessionButton } from '@/components/MoveSessionButton';
import { TranscriptEditBar } from '@/components/TranscriptEdit';
import { TabLinks } from '@/components/ui/tab-links';
import { Icon } from '@/components/Icon';
import type { Dictionary } from '@/lib/i18n';

interface TranscriptSegmentDto {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  speakerId: string | null;
}

export interface SessionDetail {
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

const TAB_KEYS = ['transcript', 'note', 'todos', 'share'] as const;
export type ReadingTab = (typeof TAB_KEYS)[number];

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Reading pane of the sessions workspace: the full voice-session workspace
 * (title/status/tags/actions header + 转录稿/摘要/待办/分享 tabs), ported from
 * the former /sessions/[id] page. All heavy lifting stays in the existing
 * client components; panes are server-rendered per ?selected=&tab=.
 */
export function SessionReadingPane({
  dict,
  detail,
  allTags,
  sessionTagIds,
  effective,
  tab,
  buildHref,
  dateFmt,
  backQuery,
}: {
  dict: Dictionary;
  detail: SessionDetail;
  allTags: Array<{ id: string; name: string }>;
  sessionTagIds: string[];
  effective: { transcription: { provider: string; model: string } | null };
  tab: ReadingTab;
  buildHref: (tab: ReadingTab) => string;
  dateFmt: Intl.DateTimeFormat;
  backQuery?: string;
}) {
  const statusLabel = dict.sessions.statusLabels[detail.session.status] ?? detail.session.status;
  const transcriptionStage = detail.stages.find((stage) => stage.stage === 'transcription');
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
  const retranscriptionBusy =
    running || summaryStage?.status === 'pending' || summaryStage?.status === 'running';

  const tabs = TAB_KEYS.map((key) => ({
    key,
    label:
      key === 'transcript'
        ? dict.export.transcript
        : key === 'note'
          ? dict.note.title
          : key === 'todos'
            ? `${dict.todos.title}${detail.actionItems.length > 0 ? ` ${detail.actionItems.length}` : ''}`
            : dict.share.title,
  }));

  return (
    <section className="flex-1 min-w-0 w-full lg:h-full flex flex-col" data-testid="session-reading">
      <AutoRefresh status={detail.session.status} />
      {detail.staleNote ? (
        <div className="error-banner" role="status" data-testid="stale-note" style={{ margin: '0.75rem 1.5rem 0' }}>
          {dict.transcriptEdit.staleNote} {dict.transcriptEdit.regenerateNoteHint}
        </div>
      ) : null}

      <header className="flex-none flex items-center gap-2 flex-wrap px-4 sm:px-6 py-3.5 border-b border-border bg-surface">
        <Link
          href={`/sessions${backQuery ? `?q=${encodeURIComponent(backQuery)}` : ''}`}
          className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon lg:hidden"
          aria-label={dict.sessions.title}
          title={dict.sessions.title}
        >
          <Icon name="back" size={15} />
        </Link>
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <SessionTitleEditor
            dict={dict}
            sessionId={detail.session.id}
            initialTitle={detail.session.title}
            status={detail.session.status}
            statusLabel={statusLabel}
          />
        </div>
        <span className="text-xs flex items-center gap-1 text-fg-muted">
          <Icon name="clock" size={13} />
          <span className="mono">{formatTime(detail.recording.durationMs)}</span>
          <span aria-hidden="true">·</span>
          {dateFmt.format(Date.parse(detail.session.createdAt))}
        </span>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          <SessionTags
            dict={dict}
            sessionId={detail.session.id}
            allTags={allTags}
            currentTagIds={sessionTagIds}
          />
          <MoveSessionButton dict={dict} sessionId={detail.session.id} />
          <DeleteSessionButton dict={dict} sessionId={detail.session.id} />
        </div>
      </header>

      <TabLinks tabs={tabs} current={tab} buildHref={buildHref} ariaLabel={dict.sessions.title} />

      <div key={tab} className="flex-1 overflow-y-auto px-6 py-4 ds-page-enter">
        {tab === 'transcript' ? (
          <div className="ds-card p-5 min-w-0" data-testid="transcript-disclosure">
            {detail.transcript ? (
              <>
                <p className="field-hint transcript-provider">
                  {detail.transcript.provider} / {detail.transcript.model} ·{' '}
                  {dict.processing.detectedLanguage}: {detail.transcript.language}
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
          </div>
        ) : null}

        {tab === 'note' ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,320px)] items-start">
            <div className="ds-card p-5 min-w-0" data-testid="note-disclosure">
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
            </div>

            <div className="space-y-4 min-w-0">
              <div className="ds-card p-4">
                <h2 className="text-sm font-semibold mt-0 mb-3 flex items-center gap-1.5">
                  <Icon name="recording" size={16} />
                  {dict.sessions.recording}
                </h2>
                <dl className="kv-list">
                  <dt>{dict.init.displayName}</dt>
                  <dd>{detail.recording.originalFilename}</dd>
                  <dt>{dict.sessions.duration}</dt>
                  <dd>{formatTime(detail.recording.durationMs)}</dd>
                  <dt>{dict.sessions.size}</dt>
                  <dd>
                    {Math.ceil(detail.recording.sizeBytes / 1024)} KB ·{' '}
                    {detail.recording.mediaFormat.toUpperCase()}
                  </dd>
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
              </div>

              <div className="ds-card p-4">
                <h2 className="text-sm font-semibold mt-0 mb-3 flex items-center gap-1.5">
                  <Icon name="settings" size={16} />
                  {dict.sessions.processingSettings}
                </h2>
                <StageControls
                  dict={dict}
                  sessionId={detail.session.id}
                  failed={failed}
                  running={running}
                  effectiveProvider={effective.transcription}
                  transcriptProvider={
                    detail.transcript
                      ? { provider: detail.transcript.provider, model: detail.transcript.model }
                      : null
                  }
                  durations={detail.processingDurations}
                  hasTranscript={detail.transcript !== null}
                  retranscriptionBusy={retranscriptionBusy}
                  transcriptionSettings={{
                    transcriptLanguage: detail.session.transcriptLanguage as 'auto' | 'zh' | 'en',
                    speakerMode: detail.session.speakerMode as 'auto' | 'on' | 'off',
                    expectedSpeakers: detail.session.expectedSpeakers,
                  }}
                />
              </div>

              {detail.note || detail.transcript ? (
                <div className="ds-card p-4">
                  <h2 className="text-sm font-semibold mt-0 mb-3 flex items-center gap-1.5">
                    <Icon name="download" size={16} />
                    {dict.export.title}
                  </h2>
                  <p className="field-hint">{dict.export.hint}</p>
                  <details className="export-options" data-testid="export-options">
                    <summary className="ds-btn ds-btn-outline">{dict.export.choose}</summary>
                    <form
                      action={`/api/sessions/${detail.session.id}/export`}
                      method="get"
                      className="export-form"
                    >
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
                        <select
                          name="content"
                          defaultValue={
                            detail.note && detail.transcript
                              ? 'both'
                              : detail.note
                                ? 'note'
                                : 'transcript'
                          }
                          data-testid="export-content"
                        >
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
                      <button className="ds-btn ds-btn-primary" type="submit" data-testid="export-submit">
                        {dict.export.download}
                      </button>
                    </form>
                  </details>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {tab === 'todos' ? (
          <div className="ds-card p-5">
            <div className="section-heading">
              <h2 className="section-title m-0">{dict.todos.title}</h2>
              {detail.actionItems.length > 0 ? (
                <span className="item-count">{detail.actionItems.length}</span>
              ) : null}
            </div>
            {detail.actionItems.length > 0 ? (
              <ul className="todo-list" data-testid="session-action-items">
                {detail.actionItems.map((item) => (
                  <li key={item.id} className={item.completed ? 'todo done' : 'todo'}>
                    <input type="checkbox" checked={item.completed} readOnly aria-label={item.text} />
                    <span className={item.completed ? 'todo-text done' : 'todo-text'}>{item.text}</span>
                    {item.dueDate ? (
                      <span className="session-meta">
                        {dict.todos.due}: {item.dueDate}
                      </span>
                    ) : null}
                    {item.assigneeName ? <span className="session-meta">@{item.assigneeName}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-state">{dict.todos.empty}</p>
            )}
          </div>
        ) : null}

        {tab === 'share' ? <TranscriptSharePanel sessionId={detail.session.id} labels={dict.share} /> : null}
      </div>
    </section>
  );
}

/** Empty state when no session is selected. */
export function ReadingPaneEmpty({ dict }: { dict: Dictionary }) {
  return (
    <section className="flex-1 min-w-0 w-full max-lg:hidden lg:h-full flex flex-col items-center justify-center" data-testid="session-reading-empty">
      <span aria-hidden="true" className="mb-3 text-fg-muted">
        <Icon name="recording" size={40} />
      </span>
      <p className="text-sm text-fg-muted m-0">{dict.sessions.empty}</p>
    </section>
  );
}

