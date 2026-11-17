import { expect, test } from '@playwright/test';

/**
 * File order matters: Playwright runs specs in name order, and init-auth owns
 * the "uninitialized instance" cases. This file sorts after it, so its
 * ensureInitialized() call never steals that first run.
 */

/**
 * Initializes the instance through the API when the suite runs standalone.
 * Uses the context-scoped request so cookies stay shared with the browser.
 */
async function ensureInitialized(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return; // already initialized
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

/**
 * The API reference is generated from the API's own route table and rendered by
 * Scalar — so what the page shows is what this deployment can actually do.
 */
test('API reference renders the generated document for signed-in users', async ({ page }) => {
  await ensureInitialized(page);
  if (!page.url().endsWith('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
  }

  // The document is fetched behind the session cookie.
  const spec = page.waitForResponse((response) => response.url().endsWith('/api/openapi.json'));

  // The top-right header icon is how a user finds it.
  await page.getByRole('link', { name: /API 参考|API reference/ }).click();
  await expect(page).toHaveURL(/\/docs$/);
  expect((await spec).status()).toBe(200);

  const reference = page.getByTestId('api-reference');
  await expect(reference.getByRole('heading', { name: 'Voice Notes API' })).toBeVisible();
  // Scalar renders a section per tag; the first one proves the document parsed.
  await expect(reference.getByRole('heading', { name: 'Health' })).toBeVisible();
  await expect(reference.getByText('Liveness and readiness probes for operators.')).toBeVisible();
  await expect(reference.getByText('OpenAPI 3.1.0')).toBeVisible();
});

test('the reference stays behind the session', async ({ page, browser }) => {
  await ensureInitialized(page);
  const anonymous = await browser.newContext();
  try {
    const stranger = await anonymous.newPage();
    await stranger.goto('/docs');
    await expect(stranger).toHaveURL(/\/login$/);
  } finally {
    await anonymous.close();
  }
});
