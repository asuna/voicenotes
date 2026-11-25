'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Dictionary } from '@/lib/i18n';
import { subscribeSeek } from '@/lib/player-seek';
import { Icon } from '@/components/Icon';

export interface PlayerSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  speakerId: string | null;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SPEAKER_COLOR_COUNT = 6;

/** m:ss — shared by the transport clock and the transcript segment buttons. */
export function formatPlayerClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

interface SeekFocus {
  segmentId: string;
  /** Bumped per request so the list scrolls again even for the same segment. */
  token: number;
}

/** Where a transcript came from: shown as compact metadata, not a header card. */
export interface TranscriptMeta {
  provider: string;
  model: string;
  language: string;
}

interface PlayerContextValue {
  dict: Dictionary;
  /** UI locale: language names and dates follow it. */
  locale: 'zh' | 'en';
  sessionId: string;
  durationMs: number;
  revision: number;
  transcriptMeta: TranscriptMeta | null;
  segments: PlayerSegment[];
  currentMs: number;
  isPlaying: boolean;
  speedIndex: number;
  activeId: string | null;
  speakerOptions: Array<{ key: string; label: string; id: string | null }>;
  speakerColorByKey: Map<string, number>;
  selectedSpeakers: Set<string>;
  onlySelectedSpeakers: boolean;
  query: string;
  normalizedQuery: string;
  matches: PlayerSegment[];
  currentMatch: number;
  visibleSegments: Array<{ segment: PlayerSegment; index: number }>;
  focus: SeekFocus | null;
  togglePlay: () => void;
  skip: (deltaMs: number) => void;
  seekTo: (ms: number, focusSegmentId?: string) => void;
  cycleSpeed: () => void;
  toggleSpeaker: (key: string) => void;
  clearSpeakers: () => void;
  setOnlySelectedSpeakers: (value: boolean) => void;
  setQuery: (value: string) => void;
  goToMatch: (index: number) => void;
  setRevision: (value: number) => void;
  /** The audio element failed (usually a missing media file). */
  mediaError: boolean;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function useTranscriptPlayer(): PlayerContextValue {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('useTranscriptPlayer must be used inside TranscriptPlayerProvider');
  return player;
}

/**
 * Playback session for one voice session: owns the audio element and the
 * transport state, and makes it available to the fixed player bar
 * (TranscriptPlayer) and the transcript panel (TranscriptPanel) — they live in
 * different parts of the page (bar above the tab strip, panel inside the
 * transcript tab) but share one playhead, so tab switches never interrupt
 * playback and the player stays visible on every tab.
 */
export function TranscriptPlayerProvider({
  dict,
  locale,
  sessionId,
  mediaFormat,
  durationMs,
  initialRevision,
  initialSegments,
  transcriptMeta = null,
  initialSeekMs = null,
  available,
  audioSrc,
  children,
}: {
  dict: Dictionary;
  locale: 'zh' | 'en';
  sessionId: string;
  mediaFormat: string;
  durationMs: number;
  initialRevision: number;
  initialSegments: PlayerSegment[];
  /** Provider, model and detected language, rendered by the transcript panel. */
  transcriptMeta?: TranscriptMeta | null;
  /** Moment (ms) a deep link points at: the playhead lands there once. */
  initialSeekMs?: number | null;
  /** False while the session has no transcript yet: no bar, no transcript panel. */
  available: boolean;
  /**
   * Audio element source. Defaults to the owner endpoint; public shares pass
   * their token-authenticated share audio URL.
   */
  audioSrc?: string;
  children: ReactNode;
}) {
  const [revision, setRevision] = useState(initialRevision);
  const [segments, setSegments] = useState(initialSegments);
  useEffect(() => {
    setRevision(initialRevision);
    setSegments(initialSegments);
  }, [initialRevision, initialSegments]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedSpeakers, setSelectedSpeakers] = useState<Set<string>>(() => new Set());
  const [onlySelectedSpeakers, setOnlySelectedSpeakers] = useState(false);
  const [query, setQueryState] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [focus, setFocus] = useState<SeekFocus | null>(null);
  const [mediaError, setMediaError] = useState(false);

  // `id` is the speaker row id (null for legacy segments without one): renaming
  // happens from the filter chip, which needs the row id, while `key` stays the
  // stable filter/colour key.
  const speakerOptions = useMemo(() => {
    const seen = new Map<string, { label: string; id: string | null }>();
    for (const segment of segments) {
      const key = segment.speakerId ?? segment.speaker;
      if (key && !seen.has(key)) seen.set(key, { label: segment.speaker ?? key, id: segment.speakerId ?? null });
    }
    return [...seen].map(([key, value]) => ({ key, label: value.label, id: value.id }));
  }, [segments]);
  const speakerColorByKey = useMemo(
    () => new Map(speakerOptions.map(({ key }, index) => [key, index % SPEAKER_COLOR_COUNT])),
    [speakerOptions],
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
    // Assigning currentTime before metadata is loaded is silently dropped.
    if (audio.readyState >= 1) audio.currentTime = ms / 1000;
    else {
      if (audio.readyState === 0) audio.load();
      audio.addEventListener(
        'loadedmetadata',
        () => {
          audio.currentTime = ms / 1000;
        },
        { once: true },
      );
    }
    setCurrentMs(ms);
    if (focusSegmentId) {
      setFocus((previous) => ({ segmentId: focusSegmentId, token: (previous?.token ?? 0) + 1 }));
    }
  }, []);

  // Mind-map jumps apply immediately: the player is persistent, so this fires
  // even while the user is on another tab. Target: the containing segment,
  // else the last one starting before the position.
  const seekToNearest = useCallback(
    (ms: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const target =
        segments.find((segment) => ms >= segment.startMs && ms < segment.endMs) ??
        [...segments].reverse().find((segment) => segment.startMs <= ms) ??
        segments[0];
      if (!target) return;
      seekTo(target.startMs, target.id);
      void audio.play().catch(() => undefined);
    },
    [segments, seekTo],
  );

  useEffect(() => subscribeSeek(sessionId, seekToNearest), [sessionId, seekToNearest]);

  // A citation link (`?t=<ms>`) lands on its moment: seek to the containing
  // segment and leave playback paused, so the user decides when to listen.
  const appliedSeekRef = useRef<number | null>(null);
  useEffect(() => {
    if (initialSeekMs === null || appliedSeekRef.current === initialSeekMs) return;
    const target =
      segments.find((segment) => initialSeekMs >= segment.startMs && initialSeekMs < segment.endMs) ??
      [...segments].reverse().find((segment) => segment.startMs <= initialSeekMs) ??
      segments[0];
    if (!target) return;
    appliedSeekRef.current = initialSeekMs;
    seekTo(target.startMs, target.id);
  }, [initialSeekMs, segments, seekTo]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }, []);

  // Skips read the playhead straight off the audio element so the global
  // shortcuts stay correct between timeupdate ticks.
  const skip = useCallback(
    (deltaMs: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const base = audio.currentTime * 1000;
      seekTo(Math.max(0, Math.min(durationMs, base + deltaMs)));
    },
    [durationMs, seekTo],
  );

  const speedIndexRef = useRef(speedIndex);
  speedIndexRef.current = speedIndex;

  const cycleSpeed = useCallback(() => {
    const next = (speedIndexRef.current + 1) % SPEEDS.length;
    setSpeedIndex(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next]!;
  }, []);

  const selectSpeed = useCallback((next: number) => {
    setSpeedIndex(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next]!;
  }, []);

  function onTimeUpdate() {
    const audio = audioRef.current;
    if (audio) setCurrentMs(audio.currentTime * 1000);
  }

  const normalizedQuery = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!normalizedQuery) return [];
    return segments.filter((segment) => segment.text.toLowerCase().includes(normalizedQuery));
  }, [segments, normalizedQuery]);

  const visibleSegments = useMemo(() => {
    const filtering = selectedSpeakers.size > 0 && onlySelectedSpeakers;
    return segments
      .map((segment, index) => ({ segment, index }))
      .filter(({ segment }) => {
        if (!filtering) return true;
        return selectedSpeakers.has(segment.speakerId ?? segment.speaker ?? '');
      });
  }, [segments, selectedSpeakers, onlySelectedSpeakers]);

  const currentMatch = matches.length > 0 ? Math.min(matchIndex, matches.length - 1) : 0;

  const goToMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const next = (index + matches.length) % matches.length;
      setMatchIndex(next);
      const target = matches[next]!;
      seekTo(target.startMs, target.id);
    },
    [matches, seekTo],
  );

  const setQuery = useCallback((value: string) => {
    setQueryState(value);
    setMatchIndex(0);
  }, []);

  const toggleSpeaker = useCallback((key: string) => {
    setSelectedSpeakers((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearSpeakers = useCallback(() => {
    setSelectedSpeakers(new Set());
    setOnlySelectedSpeakers(false);
  }, []);

  // Global transport shortcuts: space/K toggles, arrows and J/L skip, </> speed.
  useEffect(() => {
    if (!available) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      switch (event.key) {
        case ' ':
          if (isActivatableTarget(event.target)) return;
          event.preventDefault();
          togglePlay();
          return;
        case 'k':
        case 'K':
          event.preventDefault();
          togglePlay();
          return;
        case 'ArrowLeft':
        case 'j':
        case 'J':
          event.preventDefault();
          skip(-10_000);
          return;
        case 'ArrowRight':
        case 'l':
        case 'L':
          event.preventDefault();
          skip(10_000);
          return;
        case '<':
        case ',':
          event.preventDefault();
          selectSpeed(Math.max(0, speedIndexRef.current - 1));
          return;
        case '>':
        case '.':
          event.preventDefault();
          selectSpeed(Math.min(SPEEDS.length - 1, speedIndexRef.current + 1));
          return;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [available, togglePlay, skip, selectSpeed]);

  const value: PlayerContextValue = {
    dict,
    locale,
    sessionId,
    durationMs,
    revision,
    transcriptMeta,
    segments,
    currentMs,
    isPlaying,
    speedIndex,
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
    togglePlay,
    skip,
    seekTo,
    cycleSpeed,
    toggleSpeaker,
    clearSpeakers,
    setOnlySelectedSpeakers,
    setQuery,
    goToMatch,
    setRevision,
    mediaError,
  };

  return (
    <PlayerContext.Provider value={value}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- spoken recordings carry transcript text alongside */}
      <audio
        ref={audioRef}
        src={audioSrc ?? `/api/sessions/${sessionId}/recording`}
        preload="metadata"
        data-media-format={mediaFormat}
        onTimeUpdate={onTimeUpdate}
        onError={() => setMediaError(true)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      />
      {children}
    </PlayerContext.Provider>
  );
}

/**
 * The one player: a compact bar pinned under the session header, above the tab
 * strip, so the recording stays visible and seekable no matter which tab is
 * open. The transcript list itself lives in the transcript tab
 * (TranscriptPanel) and shares this playhead.
 */
export function TranscriptPlayer() {
  const player = useTranscriptPlayer();
  const { dict, durationMs, currentMs, isPlaying, togglePlay, skip, cycleSpeed } = player;
  const [dragging, setDragging] = useState(false);
  const bars = useMemo(
    () =>
      Array.from({ length: 72 }, (_, index) => {
        const hash = Math.abs(Math.sin(index * 12.9898 + player.sessionId.charCodeAt(0) * 7 + index * index * 0.37) % 1);
        return 0.25 + 0.75 * hash;
      }),
    [player.sessionId],
  );
  const progress = durationMs > 0 ? Math.min(100, (currentMs / durationMs) * 100) : 0;

  return (
    <section
      className="player player-bar"
      aria-label={dict.player.title}
      data-testid="player"
    >
      {player.mediaError ? (
        <p className="player-media-error" role="alert" data-testid="player-media-error">
          {dict.player.recordingMissing}
        </p>
      ) : null}
      <div className="player-controls">
        <button
          type="button"
          className="btn player-toggle"
          onClick={togglePlay}
          aria-label={isPlaying ? dict.player.pause : dict.player.play}
          aria-keyshortcuts="Space"
        >
          <Icon name={isPlaying ? 'pause' : 'play'} size={18} />
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => skip(-10_000)}
          aria-label={dict.player.back10}
          aria-keyshortcuts="ArrowLeft"
        >
          −10s
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => skip(10_000)}
          aria-label={dict.player.forward10}
          aria-keyshortcuts="ArrowRight"
        >
          +10s
        </button>
        <span className="player-clock" data-testid="player-clock">
          {formatPlayerClock(currentMs)} / {formatPlayerClock(durationMs)}
        </span>
        <button
          type="button"
          className="btn"
          onClick={cycleSpeed}
          aria-label={dict.player.speed}
          data-testid="speed-button"
        >
          {SPEEDS[player.speedIndex]}×
        </button>
      </div>
      <div
        className="waveform waveform-seek"
        role="slider"
        tabIndex={0}
        aria-label={dict.player.seekSlider}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs)}
        aria-valuenow={Math.round(currentMs)}
        aria-valuetext={`${formatPlayerClock(currentMs)} / ${formatPlayerClock(durationMs)}`}
        data-testid="waveform"
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') skip(-5_000);
          else if (event.key === 'ArrowRight') skip(5_000);
          else if (event.key === 'Home') player.seekTo(0);
          else if (event.key === 'End') player.seekTo(durationMs);
          else return;
          event.preventDefault();
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          seekFromPointer(event, durationMs, player.seekTo);
        }}
        onPointerMove={(event) => {
          if (dragging) seekFromPointer(event, durationMs, player.seekTo);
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
): void {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width === 0) return;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  apply(ratio * durationMs);
}
