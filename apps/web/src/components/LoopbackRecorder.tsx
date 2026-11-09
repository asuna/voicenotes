'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import {
  isLoopbackSupported,
  requestLoopbackCapture,
  LoopbackCaptureError,
} from '@/lib/loopback-capture';
import { LoopbackUploader } from '@/lib/loopback-upload';
import type { Dictionary } from '@/lib/i18n';

/**
 * System-audio loopback recorder (系统环回内录).
 *
 * Captures the loopback audio track via getDisplayMedia and streams
 * MediaRecorder chunks straight into a resumable upload session, so a crash
 * never loses confirmed bytes. Stop behaves like the upload flow: complete the
 * session, then navigate to the fresh voice session for transcription.
 */

const TIMESLICE_MS = 5000;

type Phase = 'idle' | 'requesting' | 'recording' | 'paused' | 'finishing' | 'error';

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

function loopbackFilename(prefix: string, extension: string): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(
    d.getHours(),
  )}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  return `${prefix}-${stamp}.${extension}`;
}

export function LoopbackRecorder({
  dict,
  effectiveTranscription,
}: {
  dict: Dictionary;
  effectiveTranscription: { provider: string; model: string } | null;
}) {
  const router = useRouter();
  const configured = effectiveTranscription !== null;

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const [tick, setTick] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);

  const uploaderRef = useRef<LoopbackUploader | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const pausedAtRef = useRef(0);
  const pausedAccumRef = useRef(0);
  const stoppingRef = useRef(false);
  const lastPushRef = useRef<Promise<void>>(Promise.resolve());
  const languageRef = useRef<HTMLSelectElement>(null);

  // Feature detection only on the client to avoid a hydration mismatch.
  useEffect(() => {
    setSupported(isLoopbackSupported());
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
    setUploadedBytes(0);
    setPhase('idle');
  }

  async function discard(): Promise<void> {
    if (!ACTIVE_PHASES.includes(phase) && phase !== 'error') return;
    if (!window.confirm(dict.home.loopbackDiscardConfirm)) return;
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

  async function start(): Promise<void> {
    if (!configured || phase === 'requesting') return;
    setPhase('requesting');
    setError(null);

    let capture: Awaited<ReturnType<typeof requestLoopbackCapture>>;
    try {
      capture = await requestLoopbackCapture();
    } catch (captureError) {
      setPhase('idle');
      setError(
        captureError instanceof LoopbackCaptureError
          ? captureError.kind === 'no-audio'
            ? dict.home.loopbackNoAudio
            : captureError.kind === 'denied'
              ? dict.home.loopbackDenied
              : dict.home.loopbackUnsupported
          : dict.home.loopbackFailed,
      );
      return;
    }
    streamRef.current = capture.stream;

    const uploader = new LoopbackUploader();
    uploaderRef.current = uploader;
    try {
      await uploader.open(
        loopbackFilename(dict.home.loopbackFilePrefix, capture.extension),
        {
          transcriptLanguage: languageRef.current?.value ?? 'auto',
          speakerMode: 'auto',
          expectedSpeakers: null,
          noteLanguage: null,
          autoNote: true,
        },
      );
    } catch {
      stopTracks();
      uploaderRef.current = null;
      setPhase('idle');
      setError(dict.home.loopbackFailed);
      return;
    }

    const recorder = new MediaRecorder(capture.stream, { mimeType: capture.mimeType });
    recorderRef.current = recorder;
    recorder.ondataavailable = (event: BlobEvent) => {
      const chunk = event.data;
      if (!chunk || chunk.size === 0) return;
      const pending = uploader.push(chunk).catch(() => {
        failRecording(dict.home.loopbackFailed);
      });
      lastPushRef.current = pending;
    };
    // The browser's own "Stop sharing" affordance ends the audio track.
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
        setError(dict.home.loopbackFailed);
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
    <section aria-labelledby="loopback-title" className="loopback-form">
      <div className="upload-heading">
        <span className="section-icon"><Icon name="system" size={22} /></span>
        <h2 id="loopback-title" className="section-title">{dict.home.loopbackCta}</h2>
      </div>
      <p className="field-hint">{dict.home.loopbackHint}</p>

      {configured ? null : (
        <div className="error-banner" role="alert">
          <strong>{dict.home.providerMissing}</strong>
          <br />
          {dict.home.providerMissingDetail}
        </div>
      )}

      {supported ? null : (
        <p className="field-hint loopback-unsupported" role="note">{dict.home.loopbackUnsupported}</p>
      )}

      <div className="field loopback-language-field">
        <label htmlFor="loopback-transcriptLanguage">{dict.home.transcriptLanguage}</label>
        <select
          id="loopback-transcriptLanguage"
          ref={languageRef}
          defaultValue="auto"
          disabled={!configured || active}
        >
          <option value="auto">{dict.home.languageAuto}</option>
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </div>
      <p className="field-hint">{dict.home.loopbackAutoOptions}</p>

      {phase === 'recording' || phase === 'paused' || phase === 'finishing' ? (
        <div className="loopback-live" role="status">
          <span className="loopback-timer" aria-label={dict.home.loopbackRecording}>
            <span className="loopback-dot" data-paused={phase === 'paused' ? '' : undefined} aria-hidden="true" />
            {phase === 'paused'
              ? dict.home.loopbackPaused
              : phase === 'finishing'
                ? dict.home.loopbackFinishing
                : formatElapsed(elapsed)}
          </span>
          <span className="loopback-uploaded">
            {dict.home.loopbackUploaded} {formatUploaded(uploadedBytes)}
          </span>
        </div>
      ) : null}

      {error ? (
        <p className="error-banner" role="alert" style={{ marginTop: '0.75rem' }}>
          {error}
        </p>
      ) : null}

      <div className="upload-actions loopback-actions">
        {phase === 'idle' || phase === 'error' || phase === 'requesting' ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void start()}
            disabled={!configured || !supported || phase === 'requesting'}
          >
            <Icon name="microphone" size={18} />
            {phase === 'requesting' ? dict.home.loopbackRequesting : dict.home.loopbackStart}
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
              {dict.home.loopbackStop}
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
              {dict.home.loopbackStop}
            </button>
          </>
        ) : null}

        {phase === 'finishing' ? (
          <button type="button" className="btn btn-busy" disabled>
            {dict.home.loopbackFinishing}
          </button>
        ) : null}

        {phase !== 'idle' && phase !== 'finishing' && phase !== 'error' ? (
          <button type="button" className="btn loopback-discard" onClick={() => void discard()}>
            {dict.home.loopbackDiscard}
          </button>
        ) : null}
      </div>
    </section>
  );
}
