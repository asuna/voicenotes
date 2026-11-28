import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The summary-card image (图片总结): the summary stage writes poster content
 * alongside the note, the reading pane renders it as a card on its own tab,
 * and manual regeneration + the version history behave like the mind map's.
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

async function login(page: Page) {
  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
  }
}

test('the summary card tab renders the poster, regenerates and keeps versions', async ({ page }, testInfo) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');

  await login(page);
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
    data: { filename: 'poster-meeting.wav', sizeBytes: buffer.length, options: { autoNote: true } },
  });
  expect(created.status()).toBe(201);
  const { id: uploadId, chunkSize } = (await created.json()) as { id: string; chunkSize: number };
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

  // Processing runs in the background; the poster exists once the note does.
  await expect
    .poll(
      async () => {
        const detail = await page.request.get(`/api/sessions/${sessionId}`);
        return ((await detail.json()) as { imageSummary: unknown | null }).imageSummary !== null;
      },
      { timeout: 60_000 },
    )
    .toBe(true);

  await page.goto(`/sessions?selected=${sessionId}&tab=imgsummary`);
  const poster = page.getByTestId('imgsummary-poster');
  await expect(poster).toBeVisible();
  // The mock's poster content renders inside the SVG card.
  await expect(poster.locator('svg')).toBeVisible();
  await expect(poster).toContainText('Meeting topic');
  // The card carries all five blocks: topic, outline chapters, the golden
  // line quoted from the transcript, the points and the follow-ups.
  await expect(poster).toContainText('Overview');
  await expect(poster).toContainText("Let's begin the review");
  await expect(poster).toContainText('Team reviewed the pipeline');
  await expect(poster).toContainText('Confirm the release window');
  // The first card keeps the template the summarizer picked (the mock's).
  await expect(poster).toHaveAttribute('data-layout', 'stack');
  await expect(poster).toHaveAttribute('data-palette', 'indigo');

  // The card downloads as a PNG with the paper stock baked in.
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('imgsummary-export-png').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.png$/);

  // Manual regeneration lands a second version in the history and re-lays the
  // card out: the mock keeps asking for stack/indigo, so only the server's
  // rotation explains the change.
  await page.getByTestId('imgsummary-regenerate').click();
  await expect(poster).not.toHaveAttribute('data-layout', 'stack');
  await expect(poster).toHaveAttribute('data-layout', 'split');
  await expect(poster).toHaveAttribute('data-palette', 'teal');
  await expect(page.getByTestId('version-history-imgsummary')).toBeVisible();
  await page.getByTestId('version-history-imgsummary').click();
  const list = page.getByTestId('version-list-imgsummary');
  await expect(list).toBeVisible();
  await expect(list.getByTestId('version-item-2')).toContainText(/模型生成|Generated/);
  await expect(list.getByTestId('version-item-1')).toContainText(/模型生成|Generated/);
});
