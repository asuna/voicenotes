'use client';

/**
 * Loopback (system-audio) capture for the browser recorder.
 *
 * The recorder needs a display surface to attach audio to: Chrome exposes
 * system/tab audio through getDisplayMedia ("Also share audio"). We request
 * video only because some platforms refuse audio-only display captures, then
 * stop every video track immediately and keep the audio track alone.
 *
 * Errors are classified into three user-facing kinds so the UI can explain
 * what to do next (pick a browser, grant the prompt, tick "share audio").
 */

export type LoopbackErrorKind = 'unsupported' | 'denied' | 'no-audio';

export class LoopbackCaptureError extends Error {
  readonly kind: LoopbackErrorKind;

  constructor(kind: LoopbackErrorKind, message: string) {
    super(message);
    this.name = 'LoopbackCaptureError';
    this.kind = kind;
  }
}

export interface LoopbackCapture {
  stream: MediaStream;
  mimeType: string;
  extension: 'webm' | 'ogg';
}

/** Preferred recording containers; the server sniffs real bytes, not names. */
const MIME_CANDIDATES: Array<{ mime: string; extension: 'webm' | 'ogg' }> = [
  { mime: 'audio/webm;codecs=opus', extension: 'webm' },
  { mime: 'audio/webm', extension: 'webm' },
  { mime: 'audio/ogg;codecs=opus', extension: 'ogg' },
  { mime: 'audio/ogg', extension: 'ogg' },
];

export function isLoopbackSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.isSecureContext === 'boolean' &&
    window.isSecureContext &&
    !!navigator.mediaDevices?.getDisplayMedia &&
    typeof MediaRecorder !== 'undefined'
  );
}

function pickRecorderMime(): { mime: string; extension: 'webm' | 'ogg' } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c.mime)) ?? null;
}

/**
 * Opens the display-capture prompt and returns an audio-only stream ready for
 * MediaRecorder. Throws LoopbackCaptureError with a `kind` the UI maps to a
 * localized hint. The caller owns the returned stream and must stop its tracks.
 */
export async function requestLoopbackCapture(): Promise<LoopbackCapture> {
  const chosen = pickRecorderMime();
  if (!isLoopbackSupported() || !chosen) {
    throw new LoopbackCaptureError('unsupported', 'getDisplayMedia or MediaRecorder is unavailable.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      // Video is required by Chromium for surface picks; it is discarded below.
      video: true,
      audio: {
        // The loopback feed already is the final mix; browser DSP would only
        // distort it and can suppress "meeting-like" content.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (error) {
    // The user dismissed the picker or the platform refused capture.
    throw new LoopbackCaptureError('denied', error instanceof Error ? error.message : 'capture rejected');
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new LoopbackCaptureError('no-audio', 'The chosen surface carried no audio track.');
  }
  for (const track of stream.getVideoTracks()) track.stop();

  return { stream, mimeType: chosen.mime, extension: chosen.extension };
}
