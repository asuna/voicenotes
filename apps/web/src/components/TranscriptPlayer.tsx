'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Dictionary } from '@/lib/i18n';
import { subscribeSeek } from '@/lib/player-seek';
import { SegmentEditControls } from '@/components/TranscriptEdit';
import { Icon } from '@/components/Icon';

export interface PlayerSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  speakerId: string | null;
}

export interface TranscriptRevisionState {
  revision: number;
  segments: PlayerSegment[];
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SPEAKER_COLOR_COUNT = 6;

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Recording player with transcript sync: click a segment to seek, the active
 * segment follows playback (marked with an arrow and aria-current, never color
 * alone), speed control, ±10s jumps, and a schematic waveform that degrades
 * gracefully when peaks are unavailable.
 */
export function TranscriptPlayer({
  dict,
  sessionId,
  mediaFormat,
  durationMs,
  initialRevision,
  initialSegments,
  mode,
}: {
  dict: Dictionary;
  sessionId: string;
  mediaFormat: string;
  durationMs: number;
  initialRevision: number;
  initialSegments: PlayerSegment[];
  /** 'full' renders the transcript panel; 'dock' renders the persistent mini bar. */
  mode: 'full' | 'dock';
}) {
  const router = useRouter();
  // Local revision state so edits re-render without a full reload.
  const [revision, setRevision] = useState(initialRevision);
  const [segments, setSegments] = useState(initialSegments);
  useEffect(() => {
    setRevision(initialRevision);
    setSegments(initialSegments);
  }, [initialRevision, initialSegments]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedSpeakers, setSelectedSpeakers] = useState<Set<string>>(() => new Set());
  const [onlySelectedSpeakers, setOnlySelectedSpeakers] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  const speakerOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const segment of segments) {
      const key = segment.speakerId ?? segment.speaker;
      if (key && !seen.has(key)) seen.set(key, segment.speaker ?? key);
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  }, [segments]);
  const speakerColorByKey = useMemo(
    () => new Map(speakerOptions.map(({ key }, index) => [key, index % SPEAKER_COLOR_COUNT])),
    [speakerOptions],
  );

  const bars = useMemo(
    () => Array.from({ length: 72 }, (_, index) => 0.25 + 0.75 * Math.abs(Math.sin(index * 12.9898 + sessionId.charCodeAt(0) * 7 + index * index * 0.37) % 1)),
    [sessionId],
  );

  const activeSegment = useMemo(
    () => segments.find((segment) => currentMs >= segment.startMs && currentMs < segment.endMs) ?? null,
    [segments, currentMs],
  );

  useEffect(() => {
    setActiveId(activeSegment?.id ?? null);
  }, [activeSegment?.id]);

  const seekTo = useCallback((ms: number, focusSegmentId?: string) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = ms / 1000;
    setCurrentMs(ms);
    if (focusSegmentId) {
      const item = listRef.current?.querySelector(`[data-segment-id="${focusSegmentId}"]`);
      item?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, []);

  // Mind-map jumps apply immediately: the player is persistent, so this fires
  // even while the user is on another tab (docked bar keeps playing). Target:
  // the containing segment, else the last one starting before the position.
  const seekToNearest = useCallback(
    (ms: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const target =
        segments.find((segment) => ms >= segment.startMs && ms < segment.endMs) ??
        [...segments].reverse().find((segment) => segment.startMs <= ms) ??
        segments[0];
      if (!target) return;
      const apply = () => {
        seekTo(target.startMs, target.id);
        void audio.play().catch(() => undefined);
      };
      // Setting currentTime before metadata is loaded is ignored — wait for it.
      if (audio.readyState >= 1) {
        apply();
        return;
      }
      audio.addEventListener('loadedmetadata', apply, { once: true });
    },
    [segments, seekTo],
  );

  useEffect(() => subscribeSeek(sessionId, seekToNearest), [sessionId, seekToNearest]);


  function onTimeUpdate() {
    const audio = audioRef.current;
    if (audio) setCurrentMs(audio.currentTime * 1000);
  }

  const speedIndexRef = useRef(speedIndex);
  speedIndexRef.current = speedIndex;

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }, []);

  // Skips read the playhead straight off the audio element so the global
  // keyboard listener below never acts on a stale closure.
  const skip = useCallback(
    (deltaMs: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const base = audio.currentTime * 1000;
      seekTo(Math.max(0, Math.min(durationMs, base + deltaMs)));
    },
    [durationMs, seekTo],
  );

  function cycleSpeed() {
    const next = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next]!;
  }

  const stepSpeed = useCallback((delta: number) => {
    const next = Math.min(SPEEDS.length - 1, Math.max(0, speedIndexRef.current + delta));
    setSpeedIndex(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next]!;
  }, []);

  // Player keyboard shortcuts — Space/K play-pause, ←/→ or J/L ±10s, < / >
  // speed. Inert while typing in a field and never steals Space from a
  // focused button or link (their own activation must win).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const typing = isTypingTarget(event.target);
      switch (event.key) {
        case ' ':
        case 'k':
        case 'K':
          if (typing || isActivatableTarget(event.target)) return;
          event.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
        case 'j':
        case 'J':
          if (typing) return;
          event.preventDefault();
          skip(-10_000);
          break;
        case 'ArrowRight':
        case 'l':
        case 'L':
          if (typing) return;
          event.preventDefault();
          skip(10_000);
          break;
        case '<':
        case ',':
          if (typing) return;
          event.preventDefault();
          stepSpeed(-1);
          break;
        case '>':
        case '.':
          if (typing) return;
          event.preventDefault();
          stepSpeed(1);
          break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, skip, stepSpeed]);

  const visibleSegments = useMemo(
    () => segments
      .map((segment, index) => ({ segment, index }))
      .filter(({ segment }) => !onlySelectedSpeakers || selectedSpeakers.has(segment.speakerId ?? segment.speaker ?? '')),
    [segments, onlySelectedSpeakers, selectedSpeakers],
  );

  // In-transcript search: case-insensitive substring across the visible
  // (speaker-filtered) segments; Enter jumps — and seeks — to the next hit.
  const normalizedQuery = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      normalizedQuery
        ? visibleSegments.filter(({ segment }) => segment.text.toLowerCase().includes(normalizedQuery))
        : [],
    [visibleSegments, normalizedQuery],
  );
  const currentMatch = Math.min(matchIndex, Math.max(0, matches.length - 1));
  const goToMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const bounded = ((index % matches.length) + matches.length) % matches.length;
      setMatchIndex(bounded);
      const target = matches[bounded]!.segment;
      seekTo(target.startMs, target.id);
    },
    [matches, seekTo],
  );

  const progress = durationMs > 0 ? Math.min(100, (currentMs / durationMs) * 100) : 0;

  return (
    <section
      className={mode === 'full' ? 'player player-full' : 'player player-dock'}
      aria-label={dict.player.title}
      data-testid="player"
    >
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- spoken recordings have transcript text alongside */}
      <audio
        ref={audioRef}
        src={`/api/sessions/${sessionId}/recording`}
        preload="metadata"
        onTimeUpdate={onTimeUpdate}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      />
      {mode === 'full' ? (
      <div
        className="waveform waveform-seek"
        role="slider"
        tabIndex={0}
        aria-label={dict.player.seekSlider}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs)}
        aria-valuenow={Math.round(currentMs)}
        aria-valuetext={`${formatClock(currentMs)} / ${formatClock(durationMs)}`}
        data-testid="waveform"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          seekFromPointer(event, durationMs, seekTo);
        }}
        onPointerMove={(event) => {
          if (dragging) seekFromPointer(event, durationMs, seekTo);
        }}
        onPointerUp={(event) => {
          event.currentTarget.releasePointerCapture(event.pointerId);
          setDragging(false);
        }}
        onPointerCancel={() => setDragging(false)}
      >
        {bars.map((height, index) => {
          const barPosition = (index / bars.length) * 100;
          return (
            <span
              key={index}
              style={{
                height: `${Math.round(height * 100)}%`,
                background: barPosition <= progress ? 'var(--accent)' : 'var(--border)',
              }}
            />
          );
        })}
      </div>
      ) : (
        <div
          className="dock-progress-hit"
          role="slider"
          tabIndex={0}
          aria-label={dict.player.seekSlider}
          aria-valuemin={0}
          aria-valuemax={Math.round(durationMs)}
          aria-valuenow={Math.round(currentMs)}
          aria-valuetext={`${formatClock(currentMs)} / ${formatClock(durationMs)}`}
          data-testid="dock-progress"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
            seekFromPointer(event, durationMs, seekTo);
          }}
          onPointerMove={(event) => {
            if (dragging) seekFromPointer(event, durationMs, seekTo);
          }}
          onPointerUp={(event) => {
            event.currentTarget.releasePointerCapture(event.pointerId);
            setDragging(false);
          }}
          onPointerCancel={() => setDragging(false)}
        >
          <span className="dock-progress" aria-hidden="true">
            <i style={{ width: `${progress}%` }} />
          </span>
        </div>
      )}
      <div className="player-controls">
        <button type="button" className="btn player-toggle" onClick={togglePlay} aria-label={isPlaying ? dict.player.pause : dict.player.play} aria-keyshortcuts="Space">
          <Icon name={isPlaying ? 'pause' : 'play'} size={18} />
        </button>
        <button type="button" className="btn" onClick={() => skip(-10_000)} aria-label={dict.player.back10} aria-keyshortcuts="ArrowLeft">
          −10s
        </button>
        <button type="button" className="btn" onClick={() => skip(10_000)} aria-label={dict.player.forward10} aria-keyshortcuts="ArrowRight">
          +10s
        </button>
        <span className="player-clock" data-testid="player-clock">
          {formatClock(currentMs)} / {formatClock(durationMs)}
        </span>
        <button type="button" className="btn" onClick={cycleSpeed} aria-label={dict.player.speed} data-testid="speed-button">
          {SPEEDS[speedIndex]}×
        </button>
      </div>
      {mode === 'full' && speakerOptions.length > 0 ? (
        <div className="speaker-filter" aria-label={dict.player.filterSpeakers} data-testid="speaker-filter">
          <span className="speaker-filter-label">{dict.player.filterSpeakers}</span>
          <div className="speaker-filter-options">
            {speakerOptions.map(({ key, label }, index) => (
              <button
                key={key}
                type="button"
                className={`btn speaker-filter-option${selectedSpeakers.has(key) ? ' selected' : ''}`}
                aria-pressed={selectedSpeakers.has(key)}
                data-speaker-color={index % SPEAKER_COLOR_COUNT}
                onClick={() => setSelectedSpeakers((current) => {
                  const next = new Set(current);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                })}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="speaker-filter-only">
            <input
              type="checkbox"
              checked={onlySelectedSpeakers}
              disabled={selectedSpeakers.size === 0}
              onChange={(event) => setOnlySelectedSpeakers(event.target.checked)}
            />
            <span>{dict.player.onlySelected}</span>
          </label>
          {selectedSpeakers.size > 0 ? (
            <button type="button" className="btn speaker-filter-clear" onClick={() => {
              setSelectedSpeakers(new Set());
              setOnlySelectedSpeakers(false);
            }}>
              {dict.player.clearSpeakerFilter}
            </button>
          ) : null}
        </div>
      ) : null}
      {mode === 'full' ? (
        <>
        <div className="transcript-search" data-testid="transcript-search">
          <Icon name="search" size={13} />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setMatchIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                goToMatch(event.shiftKey ? currentMatch - 1 : currentMatch + 1);
              } else if (event.key === 'Escape') {
                setQuery('');
                setMatchIndex(0);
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
                onClick={() => goToMatch(currentMatch - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="transcript-search-nav"
                aria-label={dict.player.nextMatch}
                disabled={matches.length === 0}
                onClick={() => goToMatch(currentMatch + 1)}
              >
                ↓
              </button>
            </>
          ) : null}
        </div>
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
                onClick={() => seekTo(segment.startMs, segment.id)}
                aria-label={`${dict.player.jumpTo} ${formatTime(segment.startMs)}`}
              >
                {formatTime(segment.startMs)}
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
                  setRevision(newRevision);
                  // Re-render with server truth: merges change the segment list.
                  router.refresh();
                }}
              />
            </li>
          );
        })}
      </ol>
      </>
      ) : null}
    </section>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isActivatableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('button, a, summary') !== null;
}

/** Maps a pointer position on a progress element to a media timestamp. */
function seekFromPointer(
  event: React.PointerEvent<HTMLElement>,
  durationMs: number,
  apply: (ms: number) => void,
) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width === 0) return;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  apply(ratio * durationMs);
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

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
