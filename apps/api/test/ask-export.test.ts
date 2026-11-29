import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApiHarness, type ApiHarness } from './harness.js';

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

async function signedIn() {
  const client = harness.newClient();
  await client.primeCsrf();
  const init = await client.post('/api/instance/init', OWNER);
  if (init.status !== 201) throw new Error('instance init failed');
  const login = await client.post('/api/auth/login', OWNER);
  if (login.status !== 200) throw new Error('owner login failed');
  return client;
}

/** A conversation shaped like the browser's stored chat. */
const conversation = {
  title: '周会要点',
  messages: [
    { role: 'user', text: '这次会议决定了什么？' },
    {
      role: 'assistant',
      text: '决定了三件事：\n- 下个发布窗口发布\n- 保留现有转录服务',
      sources: ['[1] 摘要 · 周会', '[2] 0:12 · 周会'],
    },
  ],
};

/** Chat exports follow the transcript formats minus subtitles. */
describe('Ask conversation export', () => {
  it('exports the conversation as Markdown with Q&A headings and sources', async () => {
    const client = await signedIn();
    const response = await client.post('/api/ask/export?format=md', conversation);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('content-disposition')).toContain('.md');
    const body = await response.text();
    expect(body).toContain('# 周会要点');
    expect(body).toContain('## Q1');
    expect(body).toContain('## A1');
    expect(body).toContain('- 下个发布窗口发布');
    expect(body).toContain('[1] 摘要 · 周会');
  });

  it('exports plain text without Markdown syntax', async () => {
    const client = await signedIn();
    const response = await client.post('/api/ask/export?format=txt', conversation);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const body = await response.text();
    expect(body).toContain('周会要点');
    expect(body).toContain('这次会议决定了什么？');
    expect(body).not.toContain('## Q1');
  });

  it('exports a standalone HTML document', async () => {
    const client = await signedIn();
    const response = await client.post('/api/ask/export?format=html', conversation);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const body = await response.text();
    expect(body.trimStart().startsWith('<!doctype html>')).toBe(true);
    expect(body).toContain('周会要点');
  });

  it('exports PDF and Word files through the note renderers', async () => {
    const client = await signedIn();
    const pdf = await client.post('/api/ask/export?format=pdf', conversation);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    expect(pdfBytes.subarray(0, 4).toString()).toBe('%PDF');

    const docx = await client.post('/api/ask/export?format=docx', conversation);
    expect(docx.status).toBe(200);
    expect(docx.headers.get('content-disposition')).toContain('.docx');
    const docxBytes = Buffer.from(await docx.arrayBuffer());
    expect(docxBytes.subarray(0, 2).toString()).toBe('PK');
  }, 30_000);

  it('rejects subtitle and unknown formats, empty conversations and anonymous callers', async () => {
    const client = await signedIn();
    const srt = await client.post('/api/ask/export?format=srt', conversation);
    expect(srt.status).toBe(400);
    const unknown = await client.post('/api/ask/export?format=csv', conversation);
    expect(unknown.status).toBe(400);

    const empty = await client.post('/api/ask/export?format=md', { messages: [] });
    expect(empty.status).toBe(400);

    const anonymous = harness.newClient();
    await anonymous.primeCsrf();
    const denied = await anonymous.post('/api/ask/export?format=md', conversation);
    expect(denied.status).toBe(401);
  });
});
