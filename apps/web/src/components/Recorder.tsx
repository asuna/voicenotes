'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { LanguageOptions } from '@/components/LanguageOptions';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  CaptureError,
  isLoopbackSupported,
  isMicSupported,
  requestLoopbackCapture,
  requestMicCapture,
  type AudioCapture,
} from '@/lib/audio-capture';
import { LiveUploader } from '@/lib/live-upload';
import type { Dictionary } from '@/lib/i18n';

/**
 * Unified home-page recorder card (录音): microphone and system-loopback
 * sources behind one phase machine. Captured audio streams into a resumable
 * upload session chunk by chunk, so a crash never loses confirmed bytes.
 * Stop completes the session and navigates to the fresh voice session.
 */

const TIMESLICE_MS = 5000;

type Phase = 'idle' | 'requesting' | 'recording' | 'paused' | 'finishing' | 'error';
type Source = 'mic' | 'system';

const ACTIVE_PHASES: Phase[] = ['recording', 'paused', 'finishing'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatUploaded(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function recordingFilename(prefix: string, extension: string): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours(),
  )}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  return `${prefix}-${stamp}.${extension}`;
}

export function Recorder({
  dict,

  compact = false,  effectiveTranscription,
}: {
  dict: Dictionary;

  /** Compact: skip the card heading (the wrapper card renders it). */
  compact?: boolean;  effectiveTranscription: { provider: string; model: string } | null;
}) {
  const router = useRouter();
  const configured = effectiveTranscription !== null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [supports, setSupports] = useState({ mic: false, system: false });
  const [tick, setTick] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);

  const uploaderRef = useRef<LiveUploader | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const pausedAtRef = useRef(0);
  const pausedAccumRef = useRef(0);
  const stoppingRef = useRef(false);
  const lastPushRef = useRef<Promise<void>>(Promise.resolve());
  // Controlled, so choices survive closing the options popover.
  const [transcriptLanguage, setTranscriptLanguage] = useState('auto');
  const [noteLanguage, setNoteLanguage] = useState('');

  // Feature detection only on the client to avoid a hydration mismatch.
  useEffect(() => {
    setSupports({ mic: isMicSupported(), system: isLoopbackSupported() });
  }, []);

  // Warn before leaving with an in-flight recording; the MediaRecorder stream
  // would die with the page and the tail bytes could not be recovered.
  useEffect(() => {
    if (!ACTIVE_PHASES.includes(phase)) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [phase]);

  // Release capture hardware if the component goes away mid-recording.
  useEffect(
    () => () => {
      for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    },
    [],
  );

  const elapsedMs = useCallback((): number => {
    if (!startedAtRef.current) return 0;
    if (phase === 'paused') return pausedAtRef.current - startedAtRef.current - pausedAccumRef.current;
    return Date.now() - startedAtRef.current - pausedAccumRef.current;
  }, [phase]);

  useEffect(() => {
    if (!ACTIVE_PHASES.includes(phase)) return;
    const timer = setInterval(() => {
      setTick((value) => value + 1);
      setUploadedBytes(uploaderRef.current?.uploadedBytes ?? 0);
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const stopTracks = useCallback(() => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }, []);

  const failRecording = useCallback(
    (message: string) => {
      if (stoppingRef.current) return;
      stoppingRef.current = true;
      try {
        recorderRef.current?.stop();
      } catch {
        // already inactive
      }
      recorderRef.current = null;
      stopTracks();
      void uploaderRef.current?.cancel();
      setPhase('error');
      setError(message);
    },
    [stopTracks],
  );

  function resetToIdle(): void {
    recorderRef.current = null;
    uploaderRef.current = null;
    startedAtRef.current = 0;
    pausedAccumRef.current = 0;
    stoppingRef.current = false;
    lastPushRef.current = Promise.resolve();
    setSource(null);
    setUploadedBytes(0);
    setPhase('idle');
  }

  async function discard(): Promise<void> {
    if (!ACTIVE_PHASES.includes(phase) && phase !== 'error') return;
    if (!window.confirm(dict.home.recorderDiscardConfirm)) return;
    stoppingRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.stop();
    }
    stopTracks();
    const uploader = uploaderRef.current;
    await uploader?.cancel();
    setError(null);
    resetToIdle();
  }

  function captureErrorText(next: Source, captureError: unknown): string {
    if (!(captureError instanceof CaptureError)) return dict.home.recorderFailed;
    if (next === 'mic') {
      if (captureError.kind === 'no-device') return dict.home.micNoDevice;
      if (captureError.kind === 'denied') return dict.home.micDenied;
      return dict.home.recorderUnsupported;
    }
    if (captureError.kind === 'no-audio') return dict.home.loopbackNoAudio;
    if (captureError.kind === 'denied') return dict.home.loopbackDenied;
    return dict.home.recorderUnsupported;
  }

  async function start(next: Source): Promise<void> {
    if (!configured || phase === 'requesting') return;
    setPhase('requesting');
    setSource(next);
    setError(null);

    let capture: AudioCapture;
    try {
      capture = next === 'mic' ? await requestMicCapture() : await requestLoopbackCapture();
    } catch (captureError) {
      setPhase('idle');
      setSource(null);
      setError(captureErrorText(next, captureError));
      return;
    }
    streamRef.current = capture.stream;

    const uploader = new LiveUploader();
    uploaderRef.current = uploader;
    try {
      await uploader.open(
        recordingFilename(
          next === 'mic' ? dict.home.micFilePrefix : dict.home.loopbackFilePrefix,
          capture.extension,
        ),
        {
          // Transcription and note language are chosen separately: the note
          // language may differ from the spoken language, and an empty value
          // means "follow the transcript".
          transcriptLanguage,
          speakerMode: 'auto',
          expectedSpeakers: null,
          noteLanguage: noteLanguage || null,
          autoNote: true,
        },
      );
    } catch {
      stopTracks();
      uploaderRef.current = null;
      setPhase('idle');
      setSource(null);
      setError(dict.home.recorderFailed);
      return;
    }

    const recorder = new MediaRecorder(capture.stream, { mimeType: capture.mimeType });
    recorderRef.current = recorder;
    recorder.ondataavailable = (event: BlobEvent) => {
      const chunk = event.data;
      if (!chunk || chunk.size === 0) return;
      const pending = uploader.push(chunk).catch(() => {
        failRecording(dict.home.recorderFailed);
      });
      lastPushRef.current = pending;
    };
    // The browser's own "stop sharing"/device-removal affordance ends the track.
    capture.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (!stoppingRef.current) void stopAndComplete();
    });

    startedAtRef.current = Date.now();
    pausedAccumRef.current = 0;
    stoppingRef.current = false;
    setUploadedBytes(0);
    recorder.start(TIMESLICE_MS);
    setPhase('recording');
  }

  function pauseCapture(): void {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    pausedAtRef.current = Date.now();
    recorder.pause();
    setPhase('paused');
  }

  function resumeCapture(): void {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;
    pausedAccumRef.current += Date.now() - pausedAtRef.current;
    recorder.resume();
    setPhase('recording');
  }

  async function stopAndComplete(): Promise<void> {
    const recorder = recorderRef.current;
    const uploader = uploaderRef.current;
    if (!recorder || !uploader || stoppingRef.current) return;
    stoppingRef.current = true;
    setPhase('finishing');

    const finish = async (): Promise<void> => {
      try {
        await lastPushRef.current;
        const result = await uploader.complete();
        recorderRef.current = null;
        stopTracks();
        resetToIdle();
        router.push(`/sessions/${result.voiceSessionId}`);
      } catch {
        void uploader.cancel();
        recorderRef.current = null;
        stopTracks();
        setPhase('error');
        setError(dict.home.recorderFailed);
      }
    };

    if (recorder.state === 'inactive') {
      stopTracks();
      await finish();
      return;
    }
    recorder.onstop = () => {
      stopTracks();
      void finish();
    };
    recorder.stop();
  }

  const elapsed = elapsedMs();
  void tick; // re-render trigger for the elapsed/uploaded readouts

  const active = ACTIVE_PHASES.includes(phase);

  return (
    <section aria-labelledby="recorder-title" className="recorder-form">
      {compact ? null : (
        <>
          <div className="upload-heading">
            <span className="section-icon"><Icon name="microphone" size={22} /></span>
            <h2 id="recorder-title" className="section-title">{dict.home.recorderCta}</h2>
          </div>
          <p className="field-hint">{dict.home.recorderHint}</p>
        </>
      )}

      {configured ? null : (
        <div className="error-banner" role="alert">
          <strong>{dict.home.providerMissing}</strong>
          <br />
          {dict.home.providerMissingDetail}
        </div>
      )}

      {supports.mic || supports.system ? null : (
        <p className="field-hint recorder-unsupported" role="note">{dict.home.recorderUnsupported}</p>
      )}

      <div className="recorder-options">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="ds-btn ds-btn-outline ds-btn-sm"
              disabled={active}
              data-testid="recorder-options-button"
            >
              <Icon name="settings" size={14} />
              {dict.home.optionsTitle}
              <Icon name="caretDown" size={12} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" width={340} data-testid="recorder-options-popover">
            <LanguageOptions
              dict={dict}
              idPrefix="recorder"
              disabled={!configured || active}
              transcriptValue={transcriptLanguage}
              onTranscriptChange={setTranscriptLanguage}
              noteValue={noteLanguage}
              onNoteChange={setNoteLanguage}
            />
            <p className="field-hint mb-0">{dict.home.recorderAutoOptions}</p>
          </PopoverContent>
        </Popover>
        {/* Compact summary of the current choices, visible without opening it. */}
        <span className="text-xs text-fg-muted" data-testid="recorder-options-summary">
          {transcriptLanguage === 'auto' ? dict.home.languageAuto : transcriptLanguage.toUpperCase()}
          {' · '}
          {noteLanguage ? noteLanguage.toUpperCase() : dict.home.noteLanguageNone}
        </span>
      </div>

      {phase === 'recording' || phase === 'paused' || phase === 'finishing' ? (
        <div className="recorder-live" role="status">
          <span
            className="recorder-timer"
            aria-label={source === 'mic' ? dict.home.micRecording : dict.home.loopbackRecording}
          >
            <span className="recorder-dot" data-paused={phase === 'paused' ? '' : undefined} aria-hidden="true" />
            {phase === 'paused'
              ? dict.home.recorderPaused
              : phase === 'finishing'
                ? dict.home.recorderFinishing
                : formatElapsed(elapsed)}
          </span>
          <span className="recorder-uploaded">
            {dict.home.recorderUploaded} {formatUploaded(uploadedBytes)}
          </span>
          <span className="recorder-source">
            {source === 'mic' ? dict.home.micRecording : dict.home.loopbackRecording}
          </span>
        </div>
      ) : null}

      {error ? (
        <p className="error-banner" role="alert" style={{ marginTop: '0.75rem' }}>
          {error}
        </p>
      ) : null}

      <div className="upload-actions recorder-actions">
        {phase === 'idle' || phase === 'error' ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void start('mic')}
              disabled={!configured || !supports.mic}
            >
              <Icon name="microphone" size={18} />
              {dict.home.micStart}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void start('system')}
              disabled={!configured || !supports.system}
            >
              <Icon name="system" size={18} />
              {dict.home.systemStart}
            </button>
          </>
        ) : null}

        {phase === 'requesting' ? (
          <button type="button" className="btn btn-busy" disabled>
            {dict.home.recorderRequesting}
          </button>
        ) : null}

        {phase === 'recording' ? (
          <>
            <button type="button" className="btn" onClick={pauseCapture}>
              <Icon name="pause" size={18} />
              {dict.home.pause}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void stopAndComplete()}>
              <Icon name="stop" size={18} />
              {dict.home.recorderStop}
            </button>
          </>
        ) : null}

        {phase === 'paused' ? (
          <>
            <button type="button" className="btn" onClick={resumeCapture}>
              <Icon name="play" size={18} />
              {dict.home.resume}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void stopAndComplete()}>
              <Icon name="stop" size={18} />
              {dict.home.recorderStop}
            </button>
          </>
        ) : null}

        {phase === 'finishing' ? (
          <button type="button" className="btn btn-busy" disabled>
            {dict.home.recorderFinishing}
          </button>
        ) : null}

        {phase !== 'idle' && phase !== 'finishing' && phase !== 'error' && phase !== 'requesting' ? (
          <button type="button" className="btn recorder-discard" onClick={() => void discard()}>
            {dict.home.recorderDiscard}
          </button>
        ) : null}
      </div>
    </section>
  );
}
