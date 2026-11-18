import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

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
  return page.evaluate(() =>
    decodeURIComponent(
      document.cookie
        .split('; ')
        .find((row) => row.startsWith('vn_csrf='))
        ?.split('=')[1] ?? '',
    ),
  );
}

/**
 * The session Share tab opens on the links that already exist: the link
 * options only appear once the create button is pressed, and the links
 * themselves are a data table with their expiry, view count, audio opt-in and
 * a delete button.
 */
test('share links are created on demand and managed in a data table', async ({ page }, testInfo) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');

  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码$|^Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
  }
  await expect(page).toHaveURL(/\/home$/);

  // Uploads stay disabled until a transcription provider is configured.
  await page.request.put('/api/settings/provider-configs', {
    headers: { 'x-csrf-token': await currentCsrf(page) },
    data: {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${mockBase}/openai/v1`,
      credential: 'good-key',
    },
  });
  await page.goto('/home');

  const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
  await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
  await expect(page.getByTestId('file-meta')).toContainText('meeting-recording.wav');
  await page.getByTestId('upload-options-button').click();
  await page.getByTestId('upload-start').click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  const sessionId = new URL(page.url()).pathname.split('/').pop()!;

  // The Share tab starts clean: no form, no links, just the create button.
  await page.goto(`/sessions/${sessionId}?tab=share`);
  const panel = page.getByTestId('share-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('share-create-form')).toHaveCount(0);
  await expect(panel).toContainText(/尚未创建分享链接|No share links yet/);

  // Pressing create reveals the options; cancelling hides them again.
  await page.getByTestId('share-create-open').click();
  await expect(page.getByTestId('share-create-form')).toBeVisible();
  await page.getByRole('button', { name: /取消|Cancel/ }).click();
  await expect(page.getByTestId('share-create-form')).toHaveCount(0);

  // Create one, opting in to audio at creation time.
  await page.getByTestId('share-create-open').click();
  await page.getByTestId('share-create-audio').check();
  await page.getByTestId('share-create-submit').click();
  await expect(page.getByTestId('share-create-form')).toHaveCount(0);

  const list = (await (
    await page.request.get(`/api/sessions/${sessionId}/shares`)
  ).json()) as { shares: Array<{ id: string; includeAudio: boolean; revoked: boolean }> };
  const share = list.shares[0]!;
  expect(share.includeAudio).toBe(true);
  expect(share.revoked).toBe(false);

  // The one-time link shown after creation is the same link the table recovers.
  const createdLink = await page.getByLabel(/分享链接已创建|Share link created/).inputValue();
  expect(createdLink).toMatch(/\/share\/[0-9a-f-]{36}\?token=/);

  // The link now lives in the table with its audio flag and a delete button.
  await expect(page.getByTestId('share-panel')).toContainText(/已创建的分享链接|Existing links/);

  // Links are long, so the table keeps them collapsed until asked for; the
  // revealed value is the very link that was just created.
  await expect(page.getByTestId(`share-link-${share.id}`)).toHaveCount(0);
  await page.getByTestId(`share-link-toggle-${share.id}`).click();
  const revealedLink = page.getByTestId(`share-link-${share.id}`);
  await expect(revealedLink).toBeVisible();
  expect(await revealedLink.inputValue()).toBe(createdLink);
  await page.getByTestId(`share-link-toggle-${share.id}`).click();
  await expect(page.getByTestId(`share-link-${share.id}`)).toHaveCount(0);
  const audioToggle = page.getByTestId(`share-audio-toggle-${share.id}`);
  await expect(audioToggle).toBeVisible();
  await expect(audioToggle).toBeChecked();
  await expect(page.getByTestId(`share-delete-${share.id}`)).toBeVisible();

  // The audio column is editable in place.
  await audioToggle.uncheck();
  await expect(audioToggle).not.toBeChecked();

  // Delete revokes the link and takes it out of the table.
  await page.getByTestId(`share-delete-${share.id}`).click();
  await expect(page.getByTestId(`share-delete-${share.id}`)).toHaveCount(0);
  await expect(page.getByTestId('share-panel')).toContainText(/尚未创建分享链接|No share links yet/);
  const after = (await (
    await page.request.get(`/api/sessions/${sessionId}/shares`)
  ).json()) as { shares: Array<{ revoked: boolean }> };
  expect(after.shares[0]!.revoked).toBe(true);
});
