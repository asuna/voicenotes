import { expect, test, type Page } from '@playwright/test';

/**
 * Audit trail e2e: user actions land in the audit log and the System
 * Administrator reads them through the shadcn data table on /ops — action
 * filtering, text search, time sorting and SQL-backed pagination.
 *
 * Named to sort after init-auth.spec so the suite still exercises the
 * uninitialized instance first.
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

test('audit log lists user actions in a server-paged data table', async ({ page }) => {
  await ensureInitialized(page);
  if (!page.url().includes('/home')) await login(page);

  // Tags are audited with their name as the safe summary (no upload needed).
  const csrf = await currentCsrf(page);
  for (let index = 0; index < 12; index += 1) {
    const created = await page.request.post('/api/tags', {
      headers: { 'x-csrf-token': csrf },
      data: { name: `AuditScoped${index}` },
    });
    expect(created.status()).toBe(201);
  }

  await page.goto('/ops');
  // The audit log lives behind the second tab of the admin page.
  await page.getByTestId('ops-tab-audit').click();
  await expect(page).toHaveURL(/\/ops\?tab=audit$/);
  const panel = page.getByTestId('audit-panel');
  await expect(panel).toBeVisible();
  const auditSearchPadding = await panel
    .getByTestId('audit-search')
    .evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingLeft));
  expect(auditSearchPadding).toBeGreaterThanOrEqual(28);

  // Scope to this test's own actions: earlier specs add their own tags and
  // sessions, so neither the unfiltered nor the tag-only list is predictable.
  await panel.getByTestId('audit-action-filter').click();
  await page.getByTestId('audit-action-filter-option-tag.create').click();
  await panel.getByTestId('audit-search').fill('AuditScoped');
  const rows = panel.locator('tbody tr');
  await expect(panel.getByTestId('data-table-page-info')).toContainText(/1\/1|1 of 1/);

  // Newest first: the last tag is on top with actor and workspace resolved.
  await expect(rows.first()).toContainText('AuditScoped11');
  await expect(rows.first()).toContainText('Owner');
  await expect(rows.first()).toContainText(/新建标签|Tag created/);

  // Shrinking the page size re-pages in SQL and enables the next-page control.
  await panel.getByTestId('data-table-page-size').click();
  await page.getByTestId('data-table-page-size-option-10').click();
  await expect(panel.getByTestId('data-table-page-info')).toContainText(/1\/2|1 of 2/);
  await expect(panel.getByTestId('data-table-next')).toBeEnabled();
  await panel.getByTestId('data-table-next').click();
  await expect(panel.getByTestId('data-table-page-info')).toContainText(/2\/2|2 of 2/);
  await expect(rows.first()).not.toContainText('AuditScoped11');

  // Text search matches the recorded summary; a miss shows the empty state.
  await panel.getByTestId('audit-search').fill('AuditScoped3');
  await expect(panel.getByTestId('data-table-page-info')).toContainText(/共 1 条|1 events/);
  await expect(rows.first()).toContainText('AuditScoped3');
  await panel.getByTestId('audit-search').fill('no-such-audit-term');
  await expect(panel).toContainText(/没有匹配的审计记录|No audit events match/);
  await panel.getByTestId('audit-search').fill('AuditScoped');
  await expect(rows.first()).toContainText('AuditScoped11');

  // Sorting by time flips the order through the server.
  await panel.getByRole('button', { name: /时间|Time/ }).click();
  await expect(rows.first()).toContainText('AuditScoped0');

  // Clearing filters drops the action scope again.
  await panel.getByTestId('audit-clear').click();
  await expect(panel.getByTestId('audit-action-filter')).toContainText(/全部操作|All actions/);
});
