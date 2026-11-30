import { expect, test, type Page } from '@playwright/test';

/** The instance must exist and the caller must be its System Administrator. */
async function signInAsOwner(page: Page): Promise<void> {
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
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
  }
  await expect(page).toHaveURL(/\/home$/);
}

test('the admin can read the request log and the failure log', async ({ page }) => {
  await signInAsOwner(page);
  // A failed request gives the warn filter something real to narrow to.
  await page.request.get('/api/sessions/00000000-0000-4000-8000-000000000000');

  await page.goto('/ops?tab=logs');
  const panel = page.getByTestId('logs-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('table')).toBeVisible({ timeout: 15_000 });
  // The page's own traffic is in the log, and the 404 is marked as a warning.
  await expect(panel).toContainText('/api/auth/me');
  // The badge renders the stored level; CSS only uppercases what you see.
  await expect(panel.getByText('warn', { exact: true }).first()).toBeVisible();

  // Filtering by level keeps only warnings.
  await page.getByTestId('logs-level-filter').click();
  await page.getByTestId('logs-level-filter-option-warn').click();
  const rowsAfterFilter = panel.locator('tbody tr');
  await expect(rowsAfterFilter.first()).toContainText('warn');
  await expect(panel.getByText('info', { exact: true })).toHaveCount(0);

  // The failure log is its own table over the durable attempts.
  await page.getByTestId('logs-mode-failures').click();
  await expect(panel).toContainText(/没有匹配的失败记录|No failures match/);
  await expect(page.getByTestId('logs-stage-filter')).toBeVisible();
  await expect(page.getByTestId('logs-provider-filter')).toBeVisible();
});

test('a member without the System Administrator role cannot reach the logs', async ({ page }) => {
  await signInAsOwner(page);
  const csrf = decodeURIComponent(
    (await page.context().cookies()).find((cookie) => cookie.name === 'vn_csrf')?.value ?? '',
  );
  const created = await page.request.post('/api/ops/users', {
    headers: { 'x-csrf-token': csrf },
    data: {
      email: 'logs-member@example.com',
      displayName: 'Member',
      password: 'correct-horse-battery',
      isSystemAdmin: false,
    },
  });
  expect(created.status()).toBe(201);

  await page.request.post('/api/auth/logout', { headers: { 'x-csrf-token': csrf } });
  await page.goto('/login');
  await page.getByLabel(/邮箱|Email/).fill('logs-member@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page).toHaveURL(/\/home$/);

  const denied = await page.request.get('/api/ops/logs');
  expect(denied.status()).toBe(403);
  const failures = await page.request.get('/api/ops/failures');
  expect(failures.status()).toBe(403);
});

test('the System Administrator can turn provider diagnostics on without a restart', async ({ page }) => {
  await signInAsOwner(page);

  await page.goto('/ops?tab=system');
  const toggle = page.getByLabel(/供应商调试日志|Provider diagnostics/);
  await expect(toggle).toBeVisible();
  // Nothing is saved yet, so the environment decides and the switch is off.
  await expect(page.getByTestId('provider-debug-follows-env')).toBeVisible();
  await expect(toggle).not.toBeChecked();

  await toggle.check();
  await expect(page.getByTestId('provider-debug-feedback')).toContainText(/已开启|enabled/);
  await expect(toggle).toBeChecked();
  // The API process picks the switch up immediately; the worker polls.
  const on = (await (await page.request.get('/api/ops/provider-debug')).json()) as {
    setting: boolean | null;
    enabled: boolean;
  };
  expect(on).toMatchObject({ setting: true, enabled: true });

  // Dropping the switch hands the decision back to VN_DEBUG_PROVIDER.
  await page.getByRole('button', { name: /改回跟随环境变量|Follow the environment again/ }).click();
  await expect(page.getByTestId('provider-debug-follows-env')).toBeVisible();
  await expect(toggle).not.toBeChecked();
  const reset = (await (await page.request.get('/api/ops/provider-debug')).json()) as { setting: boolean | null };
  expect(reset.setting).toBeNull();
});
