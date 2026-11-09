import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { probeMedia } from '../src/lib/media/probe.js';

const execFileAsync = promisify(execFile);

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const liveWebm = join(fixturesDir, 'loopback-live-recording.webm');

describe('probeMedia on browser-recorded media', () => {
  // A real Chrome MediaRecorder capture: WebM/Opus with no container Duration,
  // the byte shape every browser loopback recorder produces.
  it('recovers the duration of a live-style WebM via remux measurement', async () => {
    const probe = await probeMedia(liveWebm);
    expect(probe.formatName).toContain('matroska');
    expect(probe.hasAudio).toBe(true);
    expect(probe.hasVideo).toBe(false);
    expect(probe.audioCodec).toBe('opus');
    expect(probe.durationMs).toBeGreaterThan(9_000);
    expect(probe.durationMs).toBeLessThan(13_000);
  });

  it('leaves normally finalized media untouched', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vn-probe-'));
    try {
      const wavPath = join(dir, 'tone.wav');
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:a',
        'pcm_s16le',
        wavPath,
      ]);
      const probe = await probeMedia(wavPath);
      expect(probe.formatName).toBe('wav');
      expect(probe.durationMs).toBeGreaterThan(900);
      expect(probe.durationMs).toBeLessThan(1_500);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports corrupt for bytes that are not media', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vn-probe-'));
    try {
      const garbagePath = join(dir, 'garbage.webm');
      await writeFile(garbagePath, Buffer.from('definitely not a media file'.repeat(64)));
      await expect(probeMedia(garbagePath)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
