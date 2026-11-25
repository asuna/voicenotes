'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { SegmentEditControls } from '@/components/TranscriptEdit';
import { Icon } from '@/components/Icon';
import { formatPlayerClock, useTranscriptPlayer, type TranscriptMeta } from '@/components/TranscriptPlayer';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { VersionHistory } from '@/components/VersionHistory';
import type { Dictionary } from '@/lib/i18n';

/**
 * Transcript tab content: speaker filter, in-transcript search and the segment
 * list. It shares the fixed player's playhead through TranscriptPlayerProvider,
 * so clicking a segment seeks the one visible player and the active segment
 * follows playback whether or not this panel is mounted.
 */
export function TranscriptPanel() {
  const player = useTranscriptPlayer();
  const router = useRouter();
  const listRef = useRef<HTMLOListElement>(null);
  // Search is opt-in: the field takes a whole row, so it opens from a button.
  const [searchOpen, setSearchOpen] = useState(false);
  // Renaming lives on the speaker chips: double-click one to edit it in place.
  const [renaming, setRenaming] = useState<{ key: string; id: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const {
    dict,
    locale,
    sessionId,
    revision,
    segments,
    activeId,
    speakerOptions,
    speakerColorByKey,
    selectedSpeakers,
    onlySelectedSpeakers,
    query,
    normalizedQuery,
    matches,
    currentMatch,
    visibleSegments,
    focus,
    transcriptMeta,
  } = player;

  // Seeking can request a segment before this panel exists (mind-map jump from
  // another tab): the request lives in the shared state, so scroll it into view
  // as soon as the list renders.
  useEffect(() => {
    if (!focus) return;
    const item = listRef.current?.querySelector(`[data-segment-id="${focus.segmentId}"]`);
    item?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focus, segments]);

  async function saveSpeakerRename() {
    if (!renaming) return;
    const next = renameDraft.trim();
    if (!next) {
      setRenameError(dict.errors.fallback);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/speakers/${renaming.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: revision, displayName: next }),
      });
      if (!response?.ok) {
        setRenameError(response?.status === 409 ? dict.transcriptEdit.conflict : dict.errors.fallback);
        return;
      }
      const body = (await response.json()) as { revision: number };
      player.setRevision(body.revision);
      setRenaming(null);
      router.refresh();
    } finally {
      setRenameBusy(false);
    }
  }

  return (
    <div className="transcript-panel" data-testid="transcript-panel">
      {/* One toolbar row: speaker filters on the left, history/search and the
          provider line on the right. Two icon buttons never get a row of their
          own. */}
      <div className="transcript-toolbar">
      {speakerOptions.length > 0 ? (
        <div className="speaker-filter" aria-label={dict.player.filterSpeakers} data-testid="speaker-filter">
          <span className="speaker-filter-label">{dict.player.filterSpeakers}</span>
          <div className="speaker-filter-options">
            {speakerOptions.map(({ key, label, id }, index) => {
              if (renaming && renaming.key === key) {
                return (
                  <span key={key} className="speaker-filter-rename">
                    <input
                      autoFocus
                      value={renameDraft}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void saveSpeakerRename();
                        if (event.key === 'Escape') setRenaming(null);
                      }}
                      aria-label={dict.transcriptEdit.renameSpeaker}
                      maxLength={80}
                      data-testid="speaker-rename-input"
                    />
                    <button
                      type="button"
                      className="btn"
                      disabled={renameBusy}
                      onClick={() => void saveSpeakerRename()}
                    >
                      {dict.transcriptEdit.save}
                    </button>
                    <button type="button" className="btn" onClick={() => setRenaming(null)}>
                      {dict.transcriptEdit.cancel}
                    </button>
                  </span>
                );
              }
              return (
                <Tooltip key={key}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={`btn speaker-filter-option${selectedSpeakers.has(key) ? ' selected' : ''}`}
                      aria-pressed={selectedSpeakers.has(key)}
                      data-speaker-color={index % 6}
                      onClick={() => player.toggleSpeaker(key)}
                      onDoubleClick={() => {
                        if (!id) return;
                        setRenameError(null);
                        setRenameDraft(label);
                        setRenaming({ key, id });
                      }}
                    >
                      {label}
                    </button>
                  </TooltipTrigger>
                  {id ? <TooltipContent>{dict.player.renameSpeakerHint}</TooltipContent> : null}
                </Tooltip>
              );
            })}
          </div>
          <label className="speaker-filter-only">
            <input
              type="checkbox"
              checked={onlySelectedSpeakers}
              disabled={selectedSpeakers.size === 0}
              onChange={(event) => player.setOnlySelectedSpeakers(event.target.checked)}
            />
            <span>{dict.player.onlySelected}</span>
          </label>
          {selectedSpeakers.size > 0 ? (
            <button type="button" className="btn speaker-filter-clear" onClick={player.clearSpeakers}>
              {dict.player.clearSpeakerFilter}
            </button>
          ) : null}
        </div>
      ) : null}
        <div className="transcript-toolbar-actions">
          <VersionHistory versions={dict.versions} sessionId={sessionId} kind="transcript" />
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon flex-none"
            aria-expanded={searchOpen}
            aria-label={dict.player.searchTranscript}
            title={dict.player.searchTranscript}
            onClick={() => {
              const next = !searchOpen;
              setSearchOpen(next);
              // Collapsing drops the query so no hidden highlight filter remains.
              if (!next) player.setQuery('');
            }}
            data-testid="transcript-search-toggle"
          >
            <Icon name="search" size={14} />
          </button>
          <TranscriptMetaChip dict={dict} locale={locale} meta={transcriptMeta} />
        </div>
      </div>

      {renameError ? (
        <p className="error-banner" role="alert" data-testid="speaker-rename-error">
          {renameError}
        </p>
      ) : null}
      {searchOpen ? (
        <div className="transcript-search" data-testid="transcript-search">
        <Icon name="search" size={13} />
        <input
          type="search"
          value={query}
          onChange={(event) => player.setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              player.goToMatch(event.shiftKey ? currentMatch - 1 : currentMatch + 1);
            } else if (event.key === 'Escape') {
              player.setQuery('');
            }
          }}
          placeholder={dict.player.searchTranscript}
          aria-label={dict.player.searchTranscript}
          data-testid="transcript-search-input"
        />
        {normalizedQuery ? (
          <>
            <span className="transcript-search-count" data-testid="transcript-search-count">
              {matches.length > 0 ? `${currentMatch + 1}/${matches.length}` : dict.player.searchNoMatch}
            </span>
            <button
              type="button"
              className="transcript-search-nav"
              aria-label={dict.player.prevMatch}
              disabled={matches.length === 0}
              onClick={() => player.goToMatch(currentMatch - 1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="transcript-search-nav"
              aria-label={dict.player.nextMatch}
              disabled={matches.length === 0}
              onClick={() => player.goToMatch(currentMatch + 1)}
            >
              ↓
            </button>
          </>
        ) : null}
      </div>
      ) : null}

      <ol className="transcript-list transcript-sync" ref={listRef} tabIndex={0} data-testid="transcript">
        {visibleSegments.map(({ segment, index }) => {
          const isActive = segment.id === activeId;
          const speakerKey = segment.speakerId ?? segment.speaker ?? '';
          const speakerColor = speakerColorByKey.get(speakerKey);
          const isSpeakerSelected = selectedSpeakers.has(speakerKey);
          const previous = segments[index - 1];
          return (
            <li
              key={segment.id}
              data-segment-id={segment.id}
              data-speaker-color={speakerColor}
              aria-current={isActive ? 'true' : undefined}
              className={`segment${isActive ? ' active' : ''}${isSpeakerSelected ? ' speaker-selected' : ''}`}
            >
              <button
                type="button"
                className="segment-seek"
                onClick={() => player.seekTo(segment.startMs, segment.id)}
                aria-label={`${dict.player.jumpTo} ${formatPlayerClock(segment.startMs)}`}
              >
                {formatPlayerClock(segment.startMs)}
              </button>
              <span className="transcript-speaker">
                {isActive ? '→ ' : ''}
                {segment.speaker ?? '—'}
              </span>
              <span className="transcript-text">
                <HighlightedText text={segment.text} query={normalizedQuery} />
              </span>
              <SegmentEditControls
                dict={dict}
                sessionId={sessionId}
                revision={revision}
                segment={segment}
                previousSegmentId={previous?.id ?? null}
                onSaved={(newRevision) => {
                  player.setRevision(newRevision);
                  // Re-render with server truth: merges change the segment list.
                  router.refresh();
                }}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * "elevenlabs / scribe_v2 · 中文" in the transcript toolbar: one muted line that
 * costs no vertical space, with the raw language code in the tooltip. The full
 * provider card that used to sit above the list was mostly padding.
 */
function TranscriptMetaChip({
  dict,
  locale,
  meta,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  meta: TranscriptMeta | null;
}) {
  if (!meta) return null;
  const label = languageName(meta.language, locale) ?? meta.language;
  return (
    <span
      className="transcript-meta"
      title={`${dict.processing.detectedLanguage}: ${meta.language}`}
      data-testid="transcript-meta"
    >
      <span className="transcript-meta-provider">
        {meta.provider} / {meta.model}
      </span>
      <span aria-hidden="true">·</span>
      <span>{label}</span>
    </span>
  );
}

/** Localized language name for an ISO 639 code, when the runtime knows it. */
function languageName(code: string, locale: 'zh' | 'en'): string | null {
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(code)) return null;
  try {
    return new Intl.DisplayNames([locale === 'zh' ? 'zh-CN' : 'en-US'], { type: 'language' }).of(code) ?? null;
  } catch {
    return null;
  }
}

/** Highlights every case-insensitive occurrence of `query` inside `text`. */
function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const index = text.toLowerCase().indexOf(query);
  if (index === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark className="segment-mark">{text.slice(index, index + query.length)}</mark>
      <HighlightedText text={text.slice(index + query.length)} query={query} />
    </>
  );
}
