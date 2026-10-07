import { z } from 'zod';

/**
 * Supported media containers. Extension hints are cosmetic; the server decides
 * from magic bytes and a real container probe.
 */
export const MEDIA_FORMATS = ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'mp4', 'mov', 'webm'] as const;
export type MediaFormat = (typeof MEDIA_FORMATS)[number];

export interface MediaFormatSpec {
  format: MediaFormat;
  label: string;
  /** Byte prefixes that identify the container (checked before probing). */
  magic: Array<{ offset: number; bytes: number[] }>;
  /** ffprobe format_name values that count as this container. */
  probeNames: string[];
}

// WebM/MOV/MP4 magic matching is intentionally loose; ffprobe is the authority.
export const MEDIA_FORMAT_SPECS: MediaFormatSpec[] = [
  {
    format: 'mp3',
    label: 'MP3',
    // Two container shapes: ID3v2 tag at offset 0 ("ID3"), or a raw MPEG
    // audio frame (0xFF Ex/Fx sync) for files without an ID3v2 header.
    magic: [
      { offset: 0, bytes: [0x49, 0x44, 0x33] },
      { offset: 0, bytes: [0xff, 0xfb] },
      { offset: 0, bytes: [0xff, 0xfa] },
      { offset: 0, bytes: [0xff, 0xf3] },
      { offset: 0, bytes: [0xff, 0xf2] },
      { offset: 0, bytes: [0xff, 0xe3] },
      { offset: 0, bytes: [0xff, 0xe2] },
    ],
    probeNames: ['mp3'],
  },
  {
    format: 'm4a',
    label: 'M4A',
    magic: [{ offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }], // "ftyp" at offset 4
    probeNames: ['m4a', 'mp4', 'mov', 'mp4a', 'M4A'],
  },
  {
    format: 'wav',
    label: 'WAV',
    magic: [{ offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] }], // "RIFF"
    probeNames: ['wav'],
  },
  {
    format: 'ogg',
    label: 'OGG',
    magic: [{ offset: 0, bytes: [0x4f, 0x67, 0x67, 0x53] }], // "OggS"
    probeNames: ['ogg', 'oga'],
  },
  {
    format: 'flac',
    label: 'FLAC',
    magic: [{ offset: 0, bytes: [0x66, 0x4c, 0x61, 0x43] }], // "fLaC"
    probeNames: ['flac'],
  },
  {
    format: 'mp4',
    label: 'MP4',
    magic: [{ offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }],
    probeNames: ['mp4', 'm4a', 'mov'],
  },
  {
    format: 'mov',
    label: 'MOV',
    magic: [{ offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }],
    probeNames: ['mov', 'mp4', 'm4a'],
  },
  {
    format: 'webm',
    label: 'WebM',
    magic: [{ offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] }], // EBML
    probeNames: ['webm', 'matroska'],
  },
];

/**
 * Returns the matching format for a buffer head, or null when unrecognized.
 * ISO-BMFF containers (ftyp) are disambiguated by their major brand:
 * M4A → m4a, qt → mov, otherwise mp4.
 */
export function detectMediaFormat(head: Buffer): MediaFormat | null {
  const hasFtyp =
    head.length >= 8 &&
    head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70; // "ftyp"
  if (hasFtyp) {
    const brand = head.subarray(8, 12).toString('latin1').trim();
    if (brand.startsWith('M4A')) return 'm4a';
    if (brand.startsWith('qt')) return 'mov';
    return 'mp4';
  }
  for (const spec of MEDIA_FORMAT_SPECS) {
    if (spec.format === 'm4a' || spec.format === 'mp4' || spec.format === 'mov') continue;
    if (spec.magic.some(({ offset, bytes }) => {
      if (head.length < offset + bytes.length) return false;
      return bytes.every((byte, index) => head[offset + index] === byte);
    })) {
      return spec.format;
    }
  }
  return null;
}

/** User-facing upload options captured per voice session. */
export const TranscriptLanguageSchema = z.enum(['auto', 'zh', 'en']);
export type TranscriptLanguage = z.infer<typeof TranscriptLanguageSchema>;

export const SpeakerModeSchema = z.enum(['auto', 'on', 'off']);
export type SpeakerMode = z.infer<typeof SpeakerModeSchema>;

export const UploadOptionsSchema = z.object({
  transcriptLanguage: TranscriptLanguageSchema.default('auto'),
  speakerMode: SpeakerModeSchema.default('auto'),
  expectedSpeakers: z.number().int().min(1).max(12).nullable().default(null),
  noteLanguage: z.enum(['zh', 'en']).nullable().default(null),
  autoNote: z.boolean().default(true),
});
export type UploadOptions = z.infer<typeof UploadOptionsSchema>;

/** User-visible processing status derived from persisted stages (never stored). */
export const SESSION_STATUSES = [
  'uploaded',
  'queued_transcription',
  'transcribing',
  'transcription_failed',
  'queued_note',
  'generating_note',
  'note_failed',
  'completed',
  'cancelled',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export function deriveSessionStatus(
  stages: {
    transcription: { status: string } | null;
    summary: { status: string } | null;
  },
): SessionStatus {
  if (stages.summary) {
    switch (stages.summary.status) {
      case 'running':
      case 'leased':
        return 'generating_note';
      case 'queued':
      case 'pending':
        return 'queued_note';
      case 'failed':
        return 'note_failed';
      case 'succeeded':
        return 'completed';
      case 'cancelled':
        return 'cancelled';
    }
  }
  if (stages.transcription) {
    switch (stages.transcription.status) {
      case 'running':
      case 'leased':
        return 'transcribing';
      case 'queued':
      case 'pending':
        return 'queued_transcription';
      case 'failed':
        return 'transcription_failed';
      case 'succeeded':
        return stages.summary === null && stages.transcription.status === 'succeeded'
          ? 'completed'
          : 'queued_note';
      case 'cancelled':
        return 'cancelled';
    }
  }
  return 'uploaded';
}

/** Upload session lifecycle. Completion is idempotent and one-shot. */
export const UPLOAD_SESSION_STATUSES = ['open', 'completed', 'cancelled', 'expired'] as const;
export type UploadSessionStatus = (typeof UPLOAD_SESSION_STATUSES)[number];

/** Default part size for resumable uploads (admin-adjustable via env). */
export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
/** Open upload sessions expire after this long without completion. */
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** Stable media error codes surfaced to clients. */
export const MEDIA_ERROR_CODES = [
  'media_unsupported',
  'media_corrupt',
  'media_too_large',
  'media_too_long',
] as const;
