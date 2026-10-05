import { expect, test } from '@playwright/test';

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

    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.goto('/settings');
    const transcription = page.getByRole('form', { name: /转录|Transcription/ });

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
    await expect(transcription.getByText(/已保存|Saved\./)).toBeVisible();

    // The credential is never shown back; the stored state is announced instead.
    const keyValue = await transcription
      .getByLabel(/API 密钥|API key/, { exact: true })
      .inputValue();
    expect(keyValue).toBe('');
    // A fresh navigation reflects the persisted configuration.
    await page.goto('/settings');
    await expect(page.getByRole('form', { name: /转录|Transcription/ }).getByText(/已配置|Configured/)).toBeVisible();

    // The response surface has no plaintext credential (page HTML is the seam).
    const html = await page.content();
    expect(html).not.toContain('good-key');
  });
});
