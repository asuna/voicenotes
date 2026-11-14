import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

/**
 * Quick capture from the sessions workspace: the sidebar/panel upload and
 * record buttons open the same floating surfaces as the dashboard instead of
 * navigating to /home, and a completed upload lands on the new session.
 */

async function ensureInitialized(page: Page): Promise<void> {
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return;
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page).toHaveURL(/\/home$/);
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

test('the sessions page uploads and records in floating dialogs', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');

  await ensureInitialized(page);
  if (!page.url().includes('/home')) await login(page);

  for (const capability of ['transcription', 'summary'] as const) {
    const saved = await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: {
        scope: 'instance',
        capability,
        provider: 'openai',
        model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
        baseUrl: `${mockBase}/openai/v1`,
        credential: 'good-key',
      },
    });
    expect(saved.status()).toBe(200);
  }

  await page.goto('/sessions');
  const uploadButton = page.getByTestId('sessions-upload-button');
  const recordButton = page.getByTestId('sessions-record-button');
  const panel = page.getByTestId('sessions-capture-panel');
  await expect(uploadButton).toBeVisible();
  await expect(recordButton).toBeVisible();
  await expect(panel).toBeHidden();

  // Recording: the button expands the sidebar's Collapsible panel in place,
  // never navigating away, and Escape collapses it again.
  await recordButton.click();
  await expect(panel).toBeVisible();
  await expect(recordButton).toHaveAttribute('aria-expanded', 'true');
  await expect(page).toHaveURL(/\/sessions(\?.*)?$/);
  await expect(panel.getByRole('button', { name: /录麦克风|Record microphone/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(recordButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/\/sessions(\?.*)?$/);

  // The buttons toggle between the two capture surfaces without reloading.
  await recordButton.click();
  await expect(panel.getByRole('button', { name: /录麦克风|Record microphone/ })).toBeVisible();
  await uploadButton.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: /录麦克风|Record microphone/ })).toHaveCount(0);
  await expect(uploadButton).toHaveAttribute('aria-expanded', 'true');
  await expect(recordButton).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('sessions-capture-close').click();
  await expect(panel).toBeHidden();

  // A real upload from the panel completes into the new session and collapses.
  await uploadButton.click();
  await expect(panel).toBeVisible();
  await panel
    .getByLabel(/选择文件|Choose file/)
    .setInputFiles(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  await expect(panel.getByTestId('file-meta')).toContainText('meeting-recording.wav');

  await panel.getByTestId('upload-options-button').click();
  const options = page.getByTestId('upload-options-popover');
  await expect(options).toBeVisible();
  await page.getByTestId('upload-card-noteLanguage').click();
  await page.getByTestId('upload-card-noteLanguage-option-en').click();
  // The sidebar upload runs in the background: it announces itself with a toast
  // and refreshes the list instead of navigating to the new session.
  await page.getByTestId('upload-start').click();
  await expect(page.getByTestId('toasts')).toContainText(/上传完成|Upload complete/, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/sessions(\?.*)?$/);
  await expect(panel).toBeHidden();
});
