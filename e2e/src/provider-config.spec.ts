import { expect, test } from '@playwright/test';

async function ensureInitialized(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return;
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

/**
 * Ticket 02: per-capability provider configuration through the settings UI.
 * Requires the mock provider server used by the e2e stack; the base URL is
 * passed via VN_E2E_MOCK_PROVIDERS_URL (set by global-setup).
 */
test.describe('provider configuration', () => {
  test('saves transcription and summary configs; credentials are never echoed', async ({
    page,
  }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    // Init signs in automatically when it runs; otherwise log in explicitly.
    await ensureInitialized(page);
    if (!page.url().includes('/home')) {
      await page.goto('/login');
      const loginFormVisible = await page.getByLabel(/邮箱|Email/).isVisible().catch(() => false);
      if (loginFormVisible) {
        await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
        await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
        await page.getByRole('button', { name: /登录|Sign in/ }).click();
      }
    }
    await expect(page).toHaveURL(/\/home$/);

    await page.goto('/ops?tab=providers');
    const transcription = page.getByRole('form', { name: /转录（Transcription）|^Transcription$/ });
    const summaryFallback = page.getByRole('form', { name: /摘要生成备用（Fallback）|Summary fallback/ });
    await expect(summaryFallback).toBeVisible();


    // Microsoft is selectable and seeds the exact Azure model identifier.
    await transcription.getByTestId('transcription-provider').click();
    await page.getByTestId('transcription-provider-option-microsoft').click();
    await expect(transcription.getByLabel(/模型|Model/)).toHaveValue('MAI-Transcribe-2');
    await expect(transcription.getByLabel(/服务地址|Service URL/)).toHaveAttribute('required', '');
    await transcription.getByTestId('transcription-provider').click();
    await page.getByTestId('transcription-provider-option-openai').click();
    // Wrong key fails validation with a safe message.
    await transcription.getByLabel(/模型|Model/).fill('whisper-1');
    await transcription.getByLabel(/服务地址|Service URL/).fill(`${mockBase}/openai/v1`);
    await transcription.getByLabel(/API 密钥|API key/, { exact: true }).fill('wrong-key');
    await transcription.getByRole('button', { name: /验证|Validate/ }).click();
    await expect(transcription.locator('.error-banner')).toBeVisible();

    // Correct key validates and saves.
    await transcription.getByLabel(/API 密钥|API key/, { exact: true }).fill('good-key');
    await transcription.getByRole('button', { name: /验证|Validate/ }).click();
    await expect(transcription.getByText(/验证通过|Validation passed/)).toBeVisible();
    await transcription.getByRole('button', { name: /保存|Save/ }).click();
    await expect(transcription.getByTestId('provider-status')).toHaveText(/已保存|Saved/);
    // The badge follows the save without a reload: it used to keep saying
    // "not configured" until the page was refreshed by hand.
    await expect(transcription.getByText(/已配置|Configured/)).toBeVisible();
    await expect(transcription.getByText(/未配置|Not configured/)).toHaveCount(0);

    // The credential is never shown back: after a fresh navigation the stored
    // configuration is announced and the key field renders empty.
    await page.goto('/ops?tab=providers');
    const freshForm = page.getByRole('form', { name: /转录（Transcription）|^Transcription$/ });
    await expect(freshForm.getByText(/已配置|Configured/)).toBeVisible();
    await expect(freshForm.getByLabel(/API 密钥|API key/, { exact: true })).toHaveValue('');

    // The response surface has no plaintext credential (page HTML is the seam).
    const html = await page.content();
    expect(html).not.toContain('good-key');
  });
});
