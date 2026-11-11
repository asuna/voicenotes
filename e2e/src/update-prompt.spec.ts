import { expect, test } from '@playwright/test';

test.describe('UI update prompt', () => {
  test('offers a refresh when the served build differs from the loaded one', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    if (page.url().endsWith('/init')) {
      await page.getByLabel(/显示名|Display name/).fill('Owner');
      await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
      await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
      await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
      await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
    } else {
      await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
      await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
      await page.getByRole('button', { name: /登录|Sign in/ }).click();
      await expect(page).toHaveURL(/\/home$/, { timeout: 15_000 });
    }

    // Fresh load with a matching build: no prompt.
    await expect(page.getByTestId('update-prompt')).toHaveCount(0);

    // A deploy happens behind the user's back: the version endpoint now
    // reports a different build than the one in the loaded bundle.
    await page.route('**/ui-version', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 'deployed-999' }) }),
    );
    // Reload so the mount-time version check hits the intercepted endpoint.
    await page.reload();
    const prompt = page.getByTestId('update-prompt');
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText(/发现新版本|New version available/);

    // Dismiss snoozes; the next focus re-check within the snooze window
    // must not bring it back.
    await prompt.getByRole('button', { name: /稍后|Later/ }).click();
    await expect(prompt).toBeHidden();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('update-prompt')).toHaveCount(0);

    // Reload clears the snooze (fresh bundle still "stale"): prompt returns
    // and the refresh action reloads the page.
    await page.reload();
    await expect(page.getByTestId('update-prompt')).toBeVisible();
    await page.getByTestId('update-reload').click();
    await expect(page.getByTestId('update-prompt')).toBeVisible();
  });
});
