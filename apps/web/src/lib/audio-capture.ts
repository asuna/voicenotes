'use client';

/**
 * Audio capture for the home-page recorder card, in two flavors:
 *
 * - Microphone: `getUserMedia` with browser DSP enabled (voice notes benefit
 *   from echo cancellation and noise suppression).
 * - System loopback (系统内录): `getDisplayMedia` — Chromium needs a display
 *   surface to attach the loopback feed, so video is requested and every
 *   video track is stopped immediately; browser DSP is disabled because the
 *   loopback feed already is the final mix.
 *
 * Both classify failures into user-facing kinds so the UI can explain the
 * next step (use another browser, grant the prompt, tick "share audio").
 */

export type CaptureErrorKind = 'unsupported' | 'denied' | 'no-device' | 'no-audio';

export class CaptureError extends Error {
  readonly kind: CaptureErrorKind;

  constructor(kind: CaptureErrorKind, message: string) {
    super(message);
    this.name = 'CaptureError';
    this.kind = kind;
  }
}

export interface AudioCapture {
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

function recorderReady(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && typeof MediaRecorder !== 'undefined';
}

function pickRecorderMime(): { mime: string; extension: 'webm' | 'ogg' } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c.mime)) ?? null;
}

export function isMicSupported(): boolean {
  return recorderReady() && !!navigator.mediaDevices?.getUserMedia;
}

export function isLoopbackSupported(): boolean {
  return isMicSupported() && !!navigator.mediaDevices?.getDisplayMedia;
}

/** Opens the mic with browser DSP on; returns a stream ready for MediaRecorder. */
export async function requestMicCapture(): Promise<AudioCapture> {
  const chosen = pickRecorderMime();
  if (!isMicSupported() || !chosen) {
    throw new CaptureError('unsupported', 'getUserMedia or MediaRecorder is unavailable.');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
      throw new CaptureError('no-device', error instanceof Error ? error.message : 'microphone unavailable');
    }
    if (name === 'NotSupportedError') {
      throw new CaptureError('unsupported', error instanceof Error ? error.message : 'audio input unsupported');
    }
    throw new CaptureError('denied', error instanceof Error ? error.message : 'microphone rejected');
  }
  if (stream.getAudioTracks().length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new CaptureError('no-audio', 'The microphone produced no audio track.');
  }
  return { stream, mimeType: chosen.mime, extension: chosen.extension };
}

/**
 * Opens the display-capture prompt and returns an audio-only stream ready for
 * MediaRecorder. Throws CaptureError with a `kind` the UI maps to a
 * localized hint. The caller owns the returned stream and must stop its tracks.
 */
export async function requestLoopbackCapture(): Promise<AudioCapture> {
  const chosen = pickRecorderMime();
  if (!isLoopbackSupported() || !chosen) {
    throw new CaptureError('unsupported', 'getDisplayMedia or MediaRecorder is unavailable.');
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
    throw new CaptureError('denied', error instanceof Error ? error.message : 'capture rejected');
  }

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new CaptureError('no-audio', 'The chosen surface carried no audio track.');
  }
  for (const track of stream.getVideoTracks()) track.stop();

  return { stream, mimeType: chosen.mime, extension: chosen.extension };
}
