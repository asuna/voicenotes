import { expect, test, type Page } from '@playwright/test';

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/init');
  if (page.url().endsWith('/init')) {
    await page.getByLabel(/显示名|Display name/).fill('Owner');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
    await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
  }
  if (!page.url().includes('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码$|^Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
  }
  await expect(page).toHaveURL(/\/home$/);
}

/**
 * API tokens are created, rotated and revoked in Settings → Account, and the
 * secret is visible only once. The test drives the real UI and then calls the
 * API with nothing but the `Authorization: Bearer` header — the way an outside
 * script does — so the scope rules and the header-authoritative rule are both
 * exercised.
 */
test('a user manages API tokens from Settings', async ({ page }) => {
  await signInOwner(page);
  await page.goto('/settings?tab=account');
  await expect(page.getByTestId('api-tokens-panel')).toBeVisible();
  await expect(page.getByTestId('api-token-empty')).toBeVisible();

  // Create a read-only token; the secret is revealed exactly once.
  await page.getByTestId('api-token-name').fill('E2E script');
  await page.getByTestId('api-token-scope').selectOption('read');
  await page.getByTestId('api-token-expiry').fill('2099-12-31');
  await page.getByTestId('api-token-create').click();
  await expect(page.getByTestId('api-token-secret')).toHaveText(/^vn_/);
  const secret = ((await page.getByTestId('api-token-secret').textContent()) ?? '').trim();
  await expect(page.getByTestId('api-token-row')).toHaveCount(1);
  await expect(page.getByTestId('api-token-row')).toContainText('E2E script');
  await expect(page.getByTestId('api-token-row')).toContainText(/只读|Read-only/);

  // The secret reads, but a read-only token cannot change anything.
  expect(
    (await page.request.get('/api/sessions', { headers: { authorization: `Bearer ${secret}` } })).status(),
  ).toBe(200);
  const write = await page.request.put('/api/workspace/hotwords', {
    headers: { authorization: `Bearer ${secret}` },
    data: { hotwords: 'e2e' },
  });
  expect(write.status()).toBe(403);

  // Rotating invalidates the old secret immediately; the entry stays.
  await page.getByTestId('api-token-rotate').click();
  await expect(page.getByTestId('api-token-secret')).not.toHaveText(secret);
  const rotated = ((await page.getByTestId('api-token-secret').textContent()) ?? '').trim();
  expect(
    (await page.request.get('/api/sessions', { headers: { authorization: `Bearer ${secret}` } })).status(),
  ).toBe(401);
  expect(
    (await page.request.get('/api/sessions', { headers: { authorization: `Bearer ${rotated}` } })).status(),
  ).toBe(200);
  await expect(page.getByTestId('api-token-row')).toHaveCount(1);

  // Revoking removes it from the list and stops the secret working.
  await page.getByTestId('api-token-revoke').click();
  await page.getByTestId('api-token-revoke-confirm').click();
  await expect(page.getByTestId('api-token-row')).toHaveCount(0);
  expect(
    (await page.request.get('/api/sessions', { headers: { authorization: `Bearer ${rotated}` } })).status(),
  ).toBe(401);
});
