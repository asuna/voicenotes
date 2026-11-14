import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Initializes the instance through the API when the suite runs standalone.
 * Uses the context-scoped request so cookies stay shared with the browser.
 */
async function ensureInitialized(page: Page): Promise<void> {
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return; // already initialized
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

async function currentCsrf(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      decodeURIComponent(
        document.cookie
          .split('; ')
          .find((row) => row.startsWith('vn_csrf='))
          ?.split('=')[1] ?? '',
      ),
  );
}

type Detail = {
  note: { title: string; version: number } | null;
  transcript: { revision: number } | null;
  mindmap: { revision: number } | null;
};

async function sessionDetail(page: Page, sessionId: string): Promise<Detail> {
  const response = await page.request.get(`/api/sessions/${sessionId}`);
  expect(response.status()).toBe(200);
  return (await response.json()) as Detail;
}

/**
 * History for the three artifacts: every generated or edited version is a
 * snapshot, the panel offers them newest-first, and restoring writes the old
 * content back (recorded as a new version).
 */
test('transcript, note and mind map offer their version history and restore', async ({ page }, testInfo) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');

  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
  }
  const csrf = await currentCsrf(page);
  for (const [capability, model, scenario] of [
    ['transcription', 'whisper-1', 'transcription'],
    ['summary', 'gpt-4o-mini', 'summary'],
  ] as const) {
    const saved = await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': csrf },
      data: {
        scope: 'instance',
        capability,
        provider: 'openai',
        model,
        baseUrl: `${mockBase}/${scenario}/openai/v1`,
        credential: 'good-key',
      },
    });
    expect(saved.status()).toBe(200);
  }

  // Seed one processed session through the real API (upload → transcribe → note).
  const buffer = await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  const created = await page.request.post('/api/uploads/sessions', {
    headers: { 'x-csrf-token': csrf },
    data: { filename: 'versions-meeting.wav', sizeBytes: buffer.length, options: { autoNote: true } },
  });
  expect(created.status()).toBe(201);
  const { id: uploadId, chunkSize } = (await created.json()) as { id: string; chunkSize: number };
  // The e2e stack shrinks the chunk size to 16 KiB, so send real parts.
  for (let offset = 0; offset < buffer.length; offset += chunkSize) {
    const chunk = buffer.subarray(offset, Math.min(offset + chunkSize, buffer.length));
    const part = await page.request.put(`/api/uploads/sessions/${uploadId}/parts?offset=${offset}`, {
      headers: { 'x-csrf-token': csrf, 'content-type': 'application/octet-stream' },
      data: chunk,
    });
    expect(part.status(), await part.text()).toBe(200);
  }
  const complete = await page.request.post(`/api/uploads/sessions/${uploadId}/complete`, {
    headers: { 'x-csrf-token': csrf },
    data: {},
  });
  expect(complete.status()).toBe(201);
  const sessionId = ((await complete.json()) as { voiceSessionId: string }).voiceSessionId;

  // Processing runs in the background; the note appearing means all artifacts exist.
  await expect
    .poll(async () => (await sessionDetail(page, sessionId)).note !== null, { timeout: 60_000 })
    .toBe(true);
  const processed = await sessionDetail(page, sessionId);
  expect(processed.transcript).not.toBeNull();
  expect(processed.mindmap).not.toBeNull();
  const originalNoteTitle = processed.note!.title;

  // Note tab: edit the title, then bring the generated version back.
  await page.goto(`/sessions?selected=${sessionId}&tab=note`);
  await expect(page.getByTestId('note')).toBeVisible();
  await page.getByTestId('note-edit').click();
  await page.getByTestId('note-title-input').fill('Hand-written title');
  await page.getByTestId('note-save').click();
  await expect(page.getByTestId('note-saved')).toBeVisible();

  await page.getByTestId('version-history-note').click();
  const list = page.getByTestId('version-list-note');
  await expect(list).toBeVisible();
  await expect(list.getByTestId('version-item-2')).toContainText(/手动编辑|Edited/);
  await expect(list.getByTestId('version-item-2')).toContainText(/当前|Current/);

  await list.getByTestId('version-item-1').click();
  const preview = page.getByTestId('version-preview-note');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText(originalNoteTitle);
  await preview.getByTestId('version-restore-note').click();
  await expect(preview).toBeHidden();
  // The restored note is the current one again (the editor remounts on the bump).
  await expect(page.getByTestId('note').locator('.note-title')).toHaveText(originalNoteTitle);
  await page.getByTestId('version-history-note').click();
  await expect(page.getByTestId('version-list-note').getByTestId('version-item-3')).toContainText(
    /恢复版本|Restored/,
  );

  // The other two panels expose the same control.
  await page.goto(`/sessions?selected=${sessionId}&tab=transcript`);
  await expect(page.getByTestId('version-history-transcript')).toBeVisible();
  await page.getByTestId('version-history-transcript').click();
  await expect(page.getByTestId('version-list-transcript')).toContainText(/转写生成|Transcribed/);

  await page.goto(`/sessions?selected=${sessionId}&tab=mindmap`);
  await expect(page.getByTestId('version-history-mindmap')).toBeVisible();
  await page.getByTestId('version-history-mindmap').click();
  await expect(page.getByTestId('version-list-mindmap')).toContainText(/模型生成|Generated/);
});
