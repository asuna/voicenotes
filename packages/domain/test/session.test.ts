import { describe, expect, it } from 'vitest';
import {
  csrfTokensMatch,
  detectMediaFormat,
  isSessionLive,
  newSessionExpiry,
  normalizeEmail,
  refreshedIdleExpiry,
  InstanceInitInputSchema,
  deriveSessionStatusV2,
} from '../src/index.js';

describe('session expiry rules', () => {
  it('new sessions live within idle and absolute windows', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const expiry = newSessionExpiry(now);
    expect(isSessionLive({ revokedAt: null, ...expiry }, now)).toBe(true);
    expect(isSessionLive({ revokedAt: now, ...expiry }, now)).toBe(false);
    expect(
      isSessionLive(
        { revokedAt: null, idleExpiresAt: now, absoluteExpiresAt: expiry.absoluteExpiresAt },
        now,
      ),
    ).toBe(false);
  });

  it('rolling refresh never extends past the absolute ceiling', () => {
    const day = 24 * 60 * 60 * 1000;
    const created = new Date('2026-01-01T00:00:00Z');
    const expiry = newSessionExpiry(created);
    const lateUse = new Date(created.getTime() + 179 * day);
    const refreshed = refreshedIdleExpiry(expiry, lateUse);
    expect(refreshed.getTime()).toBe(expiry.absoluteExpiresAt.getTime());
    expect(refreshed.getTime()).toBeGreaterThan(lateUse.getTime());
  });
});

describe('email normalization', () => {
  it('lowercases and trims before storage comparisons', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });

  it('init schema requires a strong-enough password', () => {
    const weak = InstanceInitInputSchema.safeParse({
      email: 'a@b.co',
      displayName: 'A',
      password: 'short',
    });
    expect(weak.success).toBe(false);
  });
});

describe('csrf token comparison', () => {
  it('requires both values and exact equality', () => {
    expect(csrfTokensMatch(undefined, 'x')).toBe(false);
    expect(csrfTokensMatch('x', undefined)).toBe(false);
    expect(csrfTokensMatch('x', 'y')).toBe(false);
    expect(csrfTokensMatch('x', 'x')).toBe(true);
  });
});

describe('media format detection', () => {
  it('detects ID3-tagged and raw MPEG mp3 files', () => {
    const id3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(100)]);
    expect(detectMediaFormat(id3)).toBe('mp3');

    // Raw MPEG-1 Layer 3 frame sync (no ID3 header).
    const raw = Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(100)]);
    expect(detectMediaFormat(raw)).toBe('mp3');
    const rawMpeg2 = Buffer.concat([Buffer.from([0xff, 0xf3]), Buffer.alloc(100)]);
    expect(detectMediaFormat(rawMpeg2)).toBe('mp3');
  });

  it('detects ftyp containers by brand', () => {
    const m4a = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypM4A '), Buffer.alloc(50)]);
    expect(detectMediaFormat(m4a)).toBe('m4a');
    const mov = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypqt  '), Buffer.alloc(50)]);
    expect(detectMediaFormat(mov)).toBe('mov');
    const mp4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(50)]);
    expect(detectMediaFormat(mp4)).toBe('mp4');
  });

  it('rejects unknown bytes', () => {
    expect(detectMediaFormat(Buffer.from('plain text file, definitely not media'))).toBeNull();
  });
});


describe('session status during retranscription', () => {
  it('shows active transcription ahead of a previously completed summary', () => {
    expect(deriveSessionStatusV2({
      transcription: { status: 'pending' },
      summary: { status: 'succeeded' },
    })).toBe('queued_transcription');
    expect(deriveSessionStatusV2({
      transcription: { status: 'running' },
      summary: { status: 'succeeded' },
    })).toBe('transcribing');
  });
});
