import Link from 'next/link';
import { AutoRefresh } from '@/components/AutoRefresh';
import { TranscriptPlayer, TranscriptPlayerProvider } from '@/components/TranscriptPlayer';
import { TranscriptPanel } from '@/components/TranscriptPanel';
import { SessionTags } from '@/components/SessionTags';
import { TranscriptSharePanel } from '@/components/TranscriptSharePanel';
import { StageControls } from '@/components/StageControls';
import { NoteEditor } from '@/components/NoteEditor';
import { NotePreviewControls } from '@/components/NotePreviewControls';
import { SessionTitleEditor } from '@/components/SessionTitleEditor';
import { DeleteSessionButton } from '@/components/DeleteSessionButton';
import { SessionDetailHeader } from '@/components/sessions/SessionDetailHeader';
import { MoveSessionButton } from '@/components/MoveSessionButton';
import { SessionMobileMenu } from '@/components/SessionMobileMenu';
import { MindMap, type MindMapRoot } from '@/components/MindMap';
import { ImageSummaryCard, type ImageSummaryPoster } from '@/components/ImageSummaryCard';
import { SessionAskChat } from '@/components/AskChat';
import { TranscriptEditBar } from '@/components/TranscriptEdit';
import { TabLinks } from '@/components/ui/tab-links';
import { Icon } from '@/components/Icon';
import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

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
  mindmap: {
    root: MindMapRoot;
    revision: number;
    generatedFromTranscriptRevision: number | null;
    provider: string;
    model: string;
    updatedAt: string;
  } | null;
  imageSummary: {
    payload: ImageSummaryPoster;
    revision: number;
    generatedFromTranscriptRevision: number | null;
    provider: string;
    model: string;
    updatedAt: string;
  } | null;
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

const TAB_KEYS = ['transcript', 'note', 'mindmap', 'imgsummary', 'ask', 'share'] as const;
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
  locale,
  backQuery,
  seekMs = null,
  highlight = null,
}: {
  dict: Dictionary;
  detail: SessionDetail;
  allTags: Array<{ id: string; name: string }>;
  sessionTagIds: string[];
  effective: { transcription: { provider: string; model: string } | null };
  tab: ReadingTab;
  buildHref: (tab: ReadingTab) => string;
  dateFmt: Intl.DateTimeFormat;
  locale: 'zh' | 'en';
  backQuery?: string;
  /** Deep-linked moment (ms) from a citation, applied once by the player. */
  seekMs?: number | null;
  /** Cited note excerpt (`?hl=`): the note marks the blocks it covers. */
  highlight?: string | null;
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
          : key === 'mindmap'
            ? dict.mindmap.title
            : key === 'imgsummary'
              ? dict.imgsummary.title
              : key === 'ask'
              ? dict.ask.tab
              : dict.share.title,
  }));

  return (
    <section className="flex-1 min-h-0 min-w-0 w-full md:h-full flex flex-col" data-testid="session-reading">
      <AutoRefresh status={detail.session.status} />
      {detail.staleNote ? (
        <div className="error-banner" role="status" data-testid="stale-note" style={{ margin: '0.75rem 1.5rem 0' }}>
          {dict.transcriptEdit.staleNote} {dict.transcriptEdit.regenerateNoteHint}
        </div>
      ) : null}

      <SessionDetailHeader
        dict={dict}
        sessionId={detail.session.id}
        initialTitle={detail.session.title}
        status={detail.session.status}
        statusLabel={statusLabel}
        durationLabel={formatTime(detail.recording.durationMs)}
        dateLabel={dateFmt.format(Date.parse(detail.session.createdAt))}
        allTags={allTags}
        sessionTagIds={sessionTagIds}
        backHref={`/sessions${backQuery ? `?q=${encodeURIComponent(backQuery)}` : ''}`}
      />

      {/* One player for the whole detail page: it sits between the header and
          the tab strip, so the recording stays visible (and seekable) on every
          tab. The transcript list joins it through the provider below. */}
      <TranscriptPlayerProvider
        dict={dict}
        sessionId={detail.session.id}
        mediaFormat={detail.recording.mediaFormat}
        durationMs={detail.recording.durationMs}
        initialRevision={detail.transcript?.revision ?? 0}
        initialSegments={detail.transcript?.segments ?? []}
        transcriptMeta={
          detail.transcript
            ? {
                provider: detail.transcript.provider,
                model: detail.transcript.model,
                language: detail.transcript.language,
              }
            : null
        }
        locale={locale}
        initialSeekMs={seekMs ?? null}
        available={detail.transcript !== null}
      >
        {detail.transcript ? <TranscriptPlayer /> : null}

        <TabLinks tabs={tabs} current={tab} buildHref={buildHref} ariaLabel={dict.sessions.title} />

        <div
          key={tab}
          className={
            tab === 'transcript' && detail.transcript
              ? // The transcript panel scrolls on its own: metadata card on top,
                // segment list filling the rest.
                'flex flex-1 min-h-0 flex-col gap-3 px-4 pt-3 sm:px-6 sm:pt-4 ds-page-enter'
              : tab === 'ask'
                ? 'flex flex-1 min-h-0 flex-col px-4 pt-3 sm:px-6 sm:pt-4 ds-page-enter'
                : 'flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 ds-page-enter'
          }
        >
        {tab === 'transcript' ? (
          detail.transcript ? (
            // Provider/model/language moved into the transcript toolbar, so the
            // list starts at the top of the pane. The edit bar only renders when
            // a conflicting write needs attention.
            <TranscriptEditBar
              dict={dict}
              sessionId={detail.session.id}
              revision={detail.transcript.revision}
              segments={detail.transcript.segments}
            />
          ) : (
            <div className="ds-card p-5 min-w-0" data-testid="transcript-disclosure">
              <p className="empty-state">
                {detail.session.status === 'transcribing' || detail.session.status === 'queued_transcription'
                  ? dict.processing.transcribing
                  : dict.sessions.transcriptPending}
              </p>
            </div>
          )
        ) : null}

        {tab === 'ask' ? (
          detail.transcript ? (
            <SessionAskChat dict={dict} sessionId={detail.session.id} />
          ) : (
            <div className="ds-card p-5" data-testid="ask-empty">
              <p className="empty-state">{dict.ask.emptySession}</p>
            </div>
          )
        ) : null}

        {tab === 'note' ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,320px)] items-start">
            <div className="ds-card p-5 min-w-0" data-testid="note-disclosure">
              {/* Regenerating is an action on the note, so it sits above it: the
                  note itself can be long and the button was below the fold. */}
              {detail.transcript ? <NotePreviewControls dict={dict} sessionId={detail.session.id} /> : null}
              {detail.note ? (
                // Keyed by version: a restore (or any outside write) bumps it, so the
                // editor remounts with the new note instead of keeping its own state.
                <NoteEditor
                  key={detail.note.version}
                  dict={dict}
                  sessionId={detail.session.id}
                  initial={detail.note}
                  highlight={highlight}
                />
              ) : (
                <p className="empty-state" data-testid="note-empty">
                  {detail.session.status === 'generating_note' || detail.session.status === 'queued_note'
                    ? dict.note.generating
                    : dict.note.empty}
                </p>
              )}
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
                        <SelectCombobox
                          name="format"
                          defaultValue="md"
                          ariaLabel={dict.export.format}
                          testId="export-format"
                          options={[
                            { value: 'md', label: dict.export.markdown },
                            { value: 'txt', label: dict.export.plainText },
                            { value: 'pdf', label: dict.export.pdf },
                            { value: 'docx', label: dict.export.word },
                            { value: 'html', label: dict.export.html },
                            { value: 'srt', label: dict.export.srt },
                          ]}
                        />
                      </label>
                      <label className="field">
                        <span>{dict.export.content}</span>
                        <SelectCombobox
                          name="content"
                          defaultValue={
                            detail.note && detail.transcript
                              ? 'both'
                              : detail.note
                                ? 'note'
                                : 'transcript'
                          }
                          ariaLabel={dict.export.content}
                          testId="export-content"
                          options={[
                            ...(detail.note ? [{ value: 'note', label: dict.export.note }] : []),
                            ...(detail.transcript
                              ? [{ value: 'transcript', label: dict.export.transcript }]
                              : []),
                            ...(detail.note && detail.transcript
                              ? [{ value: 'both', label: dict.export.both }]
                              : []),
                          ]}
                        />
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
                  <p className="field-hint mt-2">
                    <a
                      className="text-link"
                      href={`/api/sessions/${detail.session.id}/export/session.json`}
                      data-testid="export-json"
                    >
                      <Icon name="download" size={13} />
                      {dict.export.json}
                    </a>
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {tab === 'mindmap' ? (
          <div className="ds-card p-5">
            <MindMap
              dict={dict.mindmap}
              sessionId={detail.session.id}
              sessionTitle={detail.session.title}
              root={(detail.mindmap?.root ?? null) as MindMapRoot | null}
              versions={dict.versions}
              stale={
              detail.mindmap !== null &&
              detail.mindmap.generatedFromTranscriptRevision !== null &&
              (detail.transcript?.revision ?? 0) > detail.mindmap.generatedFromTranscriptRevision
            }
              jumpHref={buildHref('transcript')}
            />
          </div>
        ) : null}
        {tab === 'imgsummary' ? (
          <div className="ds-card p-5">
            <ImageSummaryCard
              dict={dict.imgsummary}
              versions={dict.versions}
              sessionId={detail.session.id}
              sessionTitle={detail.session.title}
              brand={dict.appName}
              poster={detail.imageSummary?.payload ?? null}
              stale={
                detail.imageSummary !== null &&
                detail.imageSummary.generatedFromTranscriptRevision !== null &&
                (detail.transcript?.revision ?? 0) > detail.imageSummary.generatedFromTranscriptRevision
              }
              dateLabel={dateFmt.format(Date.parse(detail.session.createdAt))}
              durationLabel={formatTime(detail.recording.durationMs)}
            />
          </div>
        ) : null}

        {tab === 'share' ? (
          <TranscriptSharePanel sessionId={detail.session.id} labels={dict.share} locale={locale} />
        ) : null}

          {tab === 'transcript' && detail.transcript ? <TranscriptPanel /> : null}
        </div>
      </TranscriptPlayerProvider>
    </section>
  );
}

/** Empty state when no session is selected. */
export function ReadingPaneEmpty({ dict }: { dict: Dictionary }) {
  return (
    <section className="flex-1 min-w-0 w-full max-md:hidden md:h-full flex flex-col items-center justify-center" data-testid="session-reading-empty">
      <span aria-hidden="true" className="mb-3 text-fg-muted">
        <Icon name="recording" size={40} />
      </span>
      <p className="text-sm text-fg-muted m-0">{dict.sessions.selectHint}</p>
    </section>
  );
}

