import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { AppError, ErrorCode, MEDIA_ERROR_CODES } from '@voicenotes/domain';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  /** ffprobe format_name, e.g. "mov,mp4,m4a,3gp,3g2,mj2". */
  formatName: string;
  /** Container duration in milliseconds (from the format section). */
  durationMs: number;
  /** Millisecond duration of the first audio stream when present. */
  audioDurationMs: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  /** Codec names for diagnostics (safe metadata, not content). */
  audioCodec: string | null;
  videoCodec: string | null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  duration?: string;
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string };
  streams?: FfprobeStream[];
}

/**
 * Probes real media with ffprobe; never trusts extension or client MIME.
 * Throws AppError(media_corrupt) when the container cannot be parsed.
 */
export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    ));
  } catch {
    throw new AppError(ErrorCode.MediaCorrupt, 'Media could not be read.');
  }

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new AppError(ErrorCode.MediaCorrupt, 'Media could not be read.');
  }

  const streams = parsed.streams ?? [];
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const video = streams.find((stream) => stream.codec_type === 'video');
  if (!parsed.format?.format_name) {
    throw new AppError(ErrorCode.MediaCorrupt, 'Media could not be read.');
  }

  // Browser recorders (Chrome's MediaRecorder) emit WebM laid out like a live
  // stream: no container Duration and no stream duration. Fall back to a
  // stream-copy measurement before declaring the media corrupt.
  const formatDurationMs = parseDurationMs(parsed.format.duration);
  const streamDurationMs = streams.reduce<number | null>((best, stream) => {
    const value = parseDurationMs(stream.duration);
    return value !== null && (best === null || value > best) ? value : best;
  }, null);
  const durationMs =
    formatDurationMs ?? streamDurationMs ?? (await measureWithoutContainerDuration(filePath));
  if (durationMs === null) {
    throw new AppError(ErrorCode.MediaCorrupt, 'Media could not be read.');
  }

  return {
    formatName: parsed.format.format_name,
    durationMs,
    audioDurationMs: parseDurationMs(audio?.duration),
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    audioCodec: audio?.codec_name ?? null,
    videoCodec: video?.codec_name ?? null,
  };
}

/**
 * Measures a duration-less container by stream-copying it into a throwaway
 * Matroska file — the remux muxer finalizes the header with a real Duration
 * while copying packets untouched (no re-encode). Bounded by explicit
 * timeouts like every other media-lib invocation.
 */
async function measureWithoutContainerDuration(filePath: string): Promise<number | null> {
  const remuxPath = `${filePath}.probe-${randomUUID().slice(0, 8)}.mkv`;
  try {
    await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', filePath, '-c', 'copy', '-f', 'matroska', '-y', remuxPath],
      { timeout: 120_000, maxBuffer: 1024 * 1024 },
    );
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_entries', 'format=duration', remuxPath],
      { timeout: 30_000, maxBuffer: 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as { format?: { duration?: string } };
    return parseDurationMs(parsed.format?.duration);
  } catch {
    return null;
  } finally {
    await rm(remuxPath, { force: true }).catch(() => undefined);
  }
}
function parseDurationMs(value: string | undefined): number | null {
  if (value === undefined) return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1000);
}

/** Checks the probe result against the allowed container and duration limits. */
export function assertProbeAllowed(
  probe: MediaProbeResult,
  options: { allowedProbeNames: string[]; maxDurationMs: number },
): void {
  const names = probe.formatName.split(',').map((name) => name.trim().toLowerCase());
  const containerOk = options.allowedProbeNames.some((allowed) => names.includes(allowed.toLowerCase()));
  if (!containerOk) {
    throw new AppError(ErrorCode.MediaUnsupported, 'This media format is not supported.');
  }
  if (!probe.hasAudio) {
    throw new AppError(ErrorCode.MediaUnsupported, 'No audio track found in this media.');
  }
  if (probe.durationMs > options.maxDurationMs) {
    throw new AppError(ErrorCode.MediaTooLong, 'Media is longer than the allowed duration.');
  }
}

export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[number];
