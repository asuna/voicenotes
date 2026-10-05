import { execFile } from 'node:child_process';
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
  const formatDurationMs = parseDurationMs(parsed.format?.duration);
  if (!parsed.format?.format_name || formatDurationMs === null) {
    throw new AppError(ErrorCode.MediaCorrupt, 'Media could not be read.');
  }

  return {
    formatName: parsed.format.format_name,
    durationMs: formatDurationMs,
    audioDurationMs: parseDurationMs(audio?.duration),
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    audioCodec: audio?.codec_name ?? null,
    videoCodec: video?.codec_name ?? null,
  };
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
