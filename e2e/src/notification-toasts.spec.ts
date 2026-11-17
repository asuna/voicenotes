import { expect, test, type Page } from '@playwright/test';

async function login(page: Page): Promise<void> {
  // Standalone runs start on a fresh database; initialize first, then sign in.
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

/**
 * Unread server notifications render as a shadcn Toast dock in the bottom-right.
 * The API returns newest first; the dock reverses that so the newest toast is the
 * last (bottom) row, and more than one toast exposes a single "dismiss all".
 */
test('unread notifications stack bottom-right and dismiss together', async ({ page }) => {
  await login(page);
  const now = Date.now();
  const notifications = [
    {
      id: 'newest',
      kind: 'note_failed',
      title: 'Newest notification',
      summary: 'Note generation failed.',
      read: false,
      createdAt: new Date(now).toISOString(),
      voiceSessionId: null,
    },
    {
      id: 'older',
      kind: 'recording_expiring',
      title: 'Older notification',
      summary: 'The recording expires tomorrow.',
      read: false,
      createdAt: new Date(now - 60_000).toISOString(),
      voiceSessionId: null,
    },
  ];

  await page.route(/\/api\/notifications\?unread=true$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ notifications }),
    }),
  );
  let readAll = false;
  await page.route(/\/api\/notifications\/read-all$/, (route) => {
    readAll = true;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto('/home');
  const dock = page.getByTestId('notification-dock');
  const toasts = page.getByTestId('notification-toast');
  await expect(toasts).toHaveCount(2);
  await expect(toasts.last()).toContainText('Newest notification');
  await expect(page.getByTestId('notification-dismiss-all')).toBeVisible();

  // Bottom-right placement (not the top-right bell).
  const viewport = page.viewportSize()!;
  const box = await dock.boundingBox();
  expect(box!.x).toBeGreaterThan(viewport.width / 2);
  expect(box!.y).toBeGreaterThan(viewport.height / 2);

  await page.getByTestId('notification-dismiss-all').click();
  await expect(toasts).toHaveCount(0);
  expect(readAll).toBe(true);
});
