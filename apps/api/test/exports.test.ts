import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

let harness: ApiHarness;
const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery', displayName: 'Owner' };

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
});

async function authedWithCompletedSession() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('init failed');
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await client.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'summary' ? 'gpt-4o-mini' : 'whisper-1',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
  }
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  const created = await client.post('/api/uploads/sessions', {
    filename: 'export-meeting.wav',
    sizeBytes: buffer.length,
    options: { autoNote: true },
  });
  const { id } = (await created.json()) as { id: string };
  await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
    },
    body: new Uint8Array(buffer),
  });
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {});
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };
  const deadline = Date.now() + 30_000;
  for (;;) {
    const detail = await client.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) break;
    if (Date.now() > deadline) throw new Error('pipeline stalled');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { client, voiceSessionId };
}

describe('exports (full-app seam)', () => {
  it('exports markdown note, transcript text, and a rendered PDF note; reflects current saved versions', async () => {
    const { client, voiceSessionId } = await authedWithCompletedSession();

    // Rename the note via PATCH; the export must reflect the saved version.
    await client.patch(`/api/sessions/${voiceSessionId}/note`, {
      title: 'Exported Notes 标题',
      blocks: [
        { type: 'heading', text: '决策' },
        { type: 'bullet', text: '导出使用已保存版本。' },
      ],
      expectedVersion: 1,
    });

    const md = await client.get(`/api/sessions/${voiceSessionId}/export/note.md`);
    expect(md.status).toBe(200);
    expect(md.headers.get('content-type')).toContain('text/markdown');
    expect(md.headers.get('content-disposition')).toContain('attachment');
    const mdText = await md.text();
    expect(mdText).toContain('决策');
    expect(mdText).toContain('导出使用已保存版本。');
    expect(mdText).not.toContain('Meeting Notes'); // old generated version gone

    const txt = await client.get(`/api/sessions/${voiceSessionId}/export/transcript.txt`);
    expect(txt.status).toBe(200);
    const txtText = await txt.text();
    expect(txtText).toContain('Good morning everyone');
    expect(txtText).toMatch(/\[\d+:\d+\]/); // timestamped, speaker-attributed lines

    const srt = await client.get(`/api/sessions/${voiceSessionId}/export?format=srt&content=transcript`);
    expect(srt.status).toBe(200);
    expect(srt.headers.get('content-type')).toContain('application/x-subrip');
    expect(srt.headers.get('content-disposition')).toContain('.srt');
    const srtText = await srt.text();
    expect(srtText).toContain('1\n00:00:00,000 --> 00:00:02,000\n');
    expect(srtText).toContain('2\n00:00:02,000 --> 00:00:04,500\n');
    expect(srtText).toContain('Good morning everyone.');
    const html = await client.get(`/api/sessions/${voiceSessionId}/export?format=html&content=both`);
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(html.headers.get('content-disposition')).toContain('.html');
    const htmlText = await html.text();
    expect(htmlText.startsWith('<!doctype html>')).toBe(true);
    expect(htmlText).toContain('<h1>Exported Notes 标题</h1>');
    expect(htmlText).toContain('<h2>决策</h2>');
    expect(htmlText).toContain('<li>导出使用已保存版本。</li>');
    expect(htmlText).toContain('<h2>Transcript</h2>');
    expect(htmlText).toContain('Good morning everyone');

    const json = await client.get(`/api/sessions/${voiceSessionId}/export/session.json`);
    expect(json.status).toBe(200);
    expect(json.headers.get('content-type')).toContain('application/json');
    expect(json.headers.get('content-disposition')).toContain('.json');
    const payload = (await json.json()) as {
      schemaVersion: number;
      session: { id: string; title: string; tags: string[] };
      note: { title: string; markdown: string; blocks: unknown[] };
      transcript: { segments: Array<{ startMs: number; endMs: number; speaker: string | null; text: string }> };
    };
    expect(payload.schemaVersion).toBe(1);
    expect(payload.session.id).toBe(voiceSessionId);
    expect(payload.session.title).toBe('Meeting Notes');
    expect(payload.session.tags).toEqual([]);
    expect(payload.note.title).toBe('Exported Notes 标题');
    expect(payload.note.markdown).toContain('导出使用已保存版本。');
    expect(payload.note.blocks.length).toBeGreaterThan(0);
    expect(payload.transcript.segments[0]).toMatchObject({
      startMs: 0,
      speaker: expect.any(String),
    });
    expect(payload.transcript.segments[0]!.text).toContain('Good morning everyone');

    const pdf = await client.get(`/api/sessions/${voiceSessionId}/export/note.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');
    expect(pdf.headers.get('content-disposition')).toContain('attachment');
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdfBytes.length).toBeGreaterThan(1000);
  });

  it('refuses exports for unknown, unauthorized, or recycle-binned sessions', async () => {
    const { client, voiceSessionId } = await authedWithCompletedSession();

    const anonymous = await fetch(
      `${harness.baseUrl}/api/sessions/${voiceSessionId}/export/note.md`,
    );
    expect(anonymous.status).toBe(401);

    const unknown = await client.get('/api/sessions/00000000-0000-7000-8000-000000000000/export/note.md');
    expect(unknown.status).toBe(404);

    // Move to recycle bin (deleted_at) → exports 404.
    await harness.db.execute(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await import('drizzle-orm')).sql`update voice_sessions set deleted_at = now() where id = ${voiceSessionId}`,
    );
    const binned = await client.get(`/api/sessions/${voiceSessionId}/export/note.md`);
    expect(binned.status).toBe(404);
    const binnedTxt = await client.get(`/api/sessions/${voiceSessionId}/export/transcript.txt`);
    expect(binnedTxt.status).toBe(404);
    const binnedJson = await client.get(`/api/sessions/${voiceSessionId}/export/session.json`);
    expect(binnedJson.status).toBe(404);
    const binnedHtml = await client.get(`/api/sessions/${voiceSessionId}/export?format=html&content=note`);
    expect(binnedHtml.status).toBe(404);
  });
});
