'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Icon } from '@/components/Icon';
import { BrandMark } from '@/components/BrandMark';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TranscriptPlayer, TranscriptPlayerProvider, useTranscriptPlayer, type PlayerSegment } from '@/components/TranscriptPlayer';
type ShareLabels = Dictionary['share'];
type ExportFormat = 'md' | 'txt' | 'pdf' | 'docx' | 'srt';
interface SharedContent {
  note: { title: string; markdown: string } | null;
  transcript: {
    language: string | null;
    segments: Array<{ startMs: number; endMs: number; text: string; speaker: string | null }>;
  } | null;
  includeAudio?: boolean;
  durationMs?: number;
}
type View = 'loading' | 'password' | 'ready' | 'unavailable' | 'error' | 'rateLimited';

export function PublicTranscriptShare({
  shareId,
  token,
  labels,
  playerDict,
  locale,
}: {
  shareId: string;
  token: string;
  labels: ShareLabels;
  playerDict: Dictionary;
  locale: 'zh' | 'en';
}) {
  const [content, setContent] = useState<SharedContent | null>(null);
  const [password, setPassword] = useState('');
  const [view, setView] = useState<View>('loading');
  const [wrongPassword, setWrongPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [format, setFormat] = useState<ExportFormat>('md');
  const [downloading, setDownloading] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [showTimestamps, setShowTimestamps] = useState(true);

  const load = useCallback(async (accessPassword = '', signal?: AbortSignal) => {
    setLoading(true);
    setWrongPassword(false);
    setContent(null);
    if (!token) {
      setView('unavailable');
      setLoading(false);
      return;
    }
    const query = new URLSearchParams({ token, ...(accessPassword ? { password: accessPassword } : {}) });
    try {
      const response = await apiFetch(`/api/public/shares/${encodeURIComponent(shareId)}?${query}`, { signal });
      if (signal?.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setView('password');
        setWrongPassword(response.status === 403);
      } else if (response.status === 404 || response.status === 410) {
        setView('unavailable');
      } else if (response.status === 429) {
        setView('rateLimited');
      } else if (!response.ok) {
        setView('error');
      } else {
        const body = (await response.json()) as SharedContent;
        if (signal?.aborted) return;
        setContent(body);
        setView('ready');
      }
    } catch {
      if (!signal?.aborted) setView('error');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [shareId, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load('', controller.signal);
    return () => controller.abort();
  }, [load]);

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setExportError(false);
    const query = new URLSearchParams({ token, format, ...(password ? { password } : {}) });
    try {
      const response = await apiFetch(`/api/public/shares/${encodeURIComponent(shareId)}?${query}`);
      if (!response.ok) throw new Error('export_failed');
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `transcript.${format}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError(true);
    } finally {
      setDownloading(false);
    }
  }

  const note = content?.note;
  const transcript = content?.transcript;
  const hasContent = Boolean(note || transcript);
  // The audio endpoint takes the same token (+ password) credentials as the page.
  const audioUrl = content?.includeAudio
    ? `/api/public/shares/${encodeURIComponent(shareId)}/audio?token=${encodeURIComponent(token)}${password ? `&password=${encodeURIComponent(password)}` : ''}`
    : null;
  // The in-app player bar needs segment rows with stable ids; the public
  // payload's segments are plain rows keyed by position.
  const playerSegments: PlayerSegment[] = (transcript?.segments ?? []).map((segment, index) => ({
    id: String(index),
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
    speaker: segment.speaker,
    speakerId: null,
  }));
  const formats: Array<[ExportFormat, string]> = [
    ['md', 'Markdown (.md)'], ['txt', 'TXT (.txt)'], ['pdf', 'PDF (.pdf)'], ['docx', 'Word (.docx)'], ['srt', 'SRT (.srt)'],
  ];

  return (
    <main id="main-content" className="public-share-page" tabIndex={-1}>
      <header className="public-share-masthead">
        <span className="brand"><span className="brand-mark" aria-hidden="true"><BrandMark /></span>Voice Notes</span>
        <span className="public-share-readonly"><Icon name="admin" size={16} />{labels.readOnly}</span>
      </header>
      <article className="content-panel public-share-card" aria-busy={loading}>
        <header className="public-share-heading">
          <h1>{note?.title?.trim() || labels.publicTitle}</h1>
          <p>{labels.publicHint}</p>
        </header>

        {loading && view !== 'password' ? (
          <div className="public-share-loading" role="status">
            <span className="sr-only">{labels.loading}</span>
            <div className="public-share-skeleton" aria-hidden="true"><span /><span /><span /><span /></div>
          </div>
        ) : null}

        {!loading && (view === 'unavailable' || view === 'error' || view === 'rateLimited') ? (
          <div className="public-share-state" role="alert">
            <span className="public-share-state-icon"><Icon name="note" size={28} /></span>
            <h2>{view === 'unavailable' ? labels.unavailableTitle : labels.loadFailedTitle}</h2>
            <p>{view === 'unavailable' ? labels.unavailable : view === 'rateLimited' ? labels.rateLimited : labels.loadFailed}</p>
            {view === 'unavailable' ? <p className="field-hint">{labels.contactOwner}</p> : (
              <button className="btn" type="button" onClick={() => void load(password)}>{labels.retry}</button>
            )}
          </div>
        ) : null}

        {view === 'password' ? (
          <form className="public-share-unlock" onSubmit={(event) => { event.preventDefault(); void load(password); }}>
            <span className="public-share-state-icon"><Icon name="admin" size={28} /></span>
            <h2>{labels.passwordRequired}</h2>
            <p className="field-hint" id="share-password-hint">{labels.passwordHelp}</p>
            <label className="field" htmlFor="share-password">
              <span>{labels.accessPassword}</span>
              <input id="share-password" type="password" required autoFocus value={password}
                onChange={(event) => { setPassword(event.target.value); setWrongPassword(false); }}
                autoComplete="current-password" disabled={loading} aria-invalid={wrongPassword}
                aria-describedby={wrongPassword ? 'share-password-hint share-password-error' : 'share-password-hint'} />
            </label>
            {wrongPassword ? <p id="share-password-error" className="error-banner" role="alert">{labels.wrongPassword}</p> : null}
            <button className="btn btn-primary" type="submit" disabled={loading}>
              {loading ? labels.unlocking : labels.unlock}<Icon name="forward" size={18} />
            </button>
          </form>
        ) : null}

        {!loading && view === 'ready' ? (
          <Tabs defaultValue={note ? 'note' : 'transcript'}>
            <TranscriptPlayerProvider
              dict={playerDict}
              locale={locale}
              sessionId={`public-share-${shareId}`}
              mediaFormat="audio"
              durationMs={content?.durationMs ?? 0}
              initialRevision={1}
              initialSegments={playerSegments}
              available={Boolean(audioUrl)}
              audioSrc={audioUrl ?? undefined}
            >
            {hasContent ? (
              <div className="public-share-sticky">
                {audioUrl ? <TranscriptPlayer /> : null}
                <div className="public-share-nav">
                  <TabsList aria-label={labels.contents}>
                    {note ? <TabsTrigger value="note"><Icon name="note" size={18} />{labels.noteTitle}</TabsTrigger> : null}
                    {transcript ? <TabsTrigger value="transcript"><Icon name="recording" size={18} />{labels.transcriptTitle}<span className="item-count">{transcript.segments.length}</span></TabsTrigger> : null}
                  </TabsList>
                </div>
              </div>
            ) : <div className="public-share-state"><Icon name="note" size={28} /><h2>{labels.emptyTitle}</h2><p>{labels.emptyContent}</p></div>}

            {note ? (
              <TabsContent value="note" id="shared-note" className="public-share-section">
                <div className="public-section-heading"><h2><Icon name="note" />{labels.noteTitle}</h2></div>
                {note.markdown.trim() ? (
                  <div className="markdown-body public-share-note">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
                      h1: ({ children }) => <h3>{children}</h3>,
                      h2: ({ children }) => <h3>{children}</h3>,
                      input: ({ checked }) => <input type="checkbox" checked={Boolean(checked)} disabled aria-label={checked ? labels.completedItem : labels.openItem} />,
                      // Never load third-party images from a private share, including tracking pixels.
                      img: ({ alt }) => <span>{alt}</span>,
                      a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
                      table: ({ children }) => <div className="public-share-table" role="region" aria-label={labels.noteTable} tabIndex={0}><table>{children}</table></div>,
                    }}>{note.markdown}</ReactMarkdown>
                  </div>
                ) : <p className="empty-state">{labels.emptyNote}</p>}
              </TabsContent>
            ) : null}

            {transcript ? (
              <TabsContent value="transcript" id="shared-transcript" className="public-share-section">
                <div className="public-section-heading">
                  <h2><Icon name="recording" />{labels.transcriptTitle}</h2>
                  {transcript.language ? <span className="field-hint">{labels.language}: {transcript.language}</span> : null}
                </div>
                {transcript.segments.length ? (
                  <>
                    <div className="public-transcript-tools">
                      <label className="public-timestamp-toggle"><input type="checkbox" checked={showTimestamps} onChange={(event) => setShowTimestamps(event.target.checked)} />{labels.showTimestamps}</label>
                      <div className="public-share-export">
                        <label className="sr-only" htmlFor="share-export-format">{labels.exportFormat}</label>
                        <SelectCombobox
                          id="share-export-format"
                          value={format}
                          onChange={(next) => setFormat(next as ExportFormat)}
                          disabled={downloading}
                          ariaLabel={labels.exportFormat}
                          testId="share-export-format"
                          searchable={false}
                          options={formats.map(([value, label]) => ({ value, label }))}
                        />
                        <button className="btn" type="button" disabled={downloading} onClick={() => void download()}>
                          <Icon name="download" size={18} />{downloading ? labels.downloading : labels.downloadTranscript}
                        </button>
                      </div>
                    </div>
                    <p className="sr-only" role="status">{downloading ? labels.downloading : ''}</p>
                    {exportError ? <p className="error-banner" role="alert">{labels.exportFailed}</p> : null}
                    <PublicTranscriptList
                      segments={transcript.segments}
                      labels={labels}
                      showTimestamps={showTimestamps}
                      interactive={Boolean(audioUrl)}
                    />
                  </>
                ) : <p className="empty-state">{labels.emptyTranscript}</p>}
              </TabsContent>
            ) : null}
            </TranscriptPlayerProvider>
          </Tabs>
        ) : null}
      </article>
      <footer className="public-share-footer">{content?.includeAudio ? labels.privacyHintAudio : labels.privacyHint}</footer>
    </main>
  );
}

/**
 * The transcript tab's segment list wired to the shared playhead: the row
 * containing the playback position highlights automatically, and (when the
 * share includes audio) clicking a timestamp seeks and plays from there.
 */
function PublicTranscriptList({
  segments,
  labels,
  showTimestamps,
  interactive,
}: {
  segments: Array<{ startMs: number; endMs: number; text: string; speaker: string | null }>;
  labels: ShareLabels;
  showTimestamps: boolean;
  interactive: boolean;
}) {
  const player = useTranscriptPlayer();
  const listRef = useRef<HTMLOListElement>(null);

  // Follow playback: bring the active row into view without jumping the page.
  useEffect(() => {
    if (!player.activeId || !listRef.current) return;
    listRef.current
      .querySelector(`[data-segment="${player.activeId}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [player.activeId]);

  return (
    <ol
      ref={listRef}
      className={`public-transcript${showTimestamps ? '' : ' public-transcript-continuous'}`}
    >
      {segments.map((segment, index) => {
        const segmentId = String(index);
        const isActive = interactive && player.activeId === segmentId;
        return (
          <li
            key={`${segment.startMs}-${index}`}
            data-segment={segmentId}
            className={isActive ? 'is-active' : undefined}
            aria-current={isActive ? 'true' : undefined}
          >
            {showTimestamps ? (
              interactive ? (
                <button
                  type="button"
                  className="public-transcript-time"
                  onClick={() => {
                    player.seekTo(segment.startMs, segmentId);
                    if (!player.isPlaying) player.togglePlay();
                  }}
                  aria-label={`${labels.time}: ${formatTime(segment.startMs)}`}
                >
                  {formatTime(segment.startMs)}
                </button>
              ) : (
                <time aria-label={`${labels.time}: ${formatTime(segment.startMs)}`}>{formatTime(segment.startMs)}</time>
              )
            ) : null}
            <div className="public-transcript-text">
              {segment.speaker ? <strong>{segment.speaker}</strong> : null}
              <p>{segment.text}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60);
  return minutes < 60 ? `${minutes}:${seconds}` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${seconds}`;
}
