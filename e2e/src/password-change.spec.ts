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

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/邮箱|Email/).fill(email);
  await page.getByLabel(/^密码$|^Password$/).fill(password);
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page).toHaveURL(/\/home$/);
}

/**
 * A user changes their own password in Settings → Account. The current session
 * stays signed in, so the test signs out and back in with the new secret.
 */
test('a user can change their own password from Settings', async ({ page, browser }) => {
  await signInOwner(page);
  const email = 'password-change@example.com';
  const oldPassword = 'user-password-1';
  const newPassword = 'user-password-2';
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'vn_csrf')?.value;
  expect(csrf).toBeTruthy();
  const created = await page.request.post('/api/ops/users', {
    headers: { 'x-csrf-token': csrf! },
    data: { email, displayName: 'Password User', password: oldPassword, locale: 'en' },
  });
  expect(created.status()).toBe(201);

  const userContext = await browser.newContext();
  try {
    const userPage = await userContext.newPage();
    await signIn(userPage, email, oldPassword);
    await userPage.goto('/settings?tab=account');

    await userPage.locator('#current-password').fill(oldPassword);
    await userPage.locator('#new-password').fill(newPassword);
    await userPage.locator('#confirm-password').fill(newPassword);
    await userPage.getByTestId('password-change-submit').click();
    await expect(userPage.getByTestId('password-change-feedback')).toContainText(
      /密码已修改|Password changed/,
    );

    // A mismatched confirmation is caught before the request leaves the page.
    await userPage.locator('#current-password').fill(newPassword);
    await userPage.locator('#new-password').fill('another-password-3');
    await userPage.locator('#confirm-password').fill('different-password-3');
    await userPage.getByTestId('password-change-submit').click();
    await expect(userPage.getByTestId('password-change-feedback')).toContainText(
      /不一致|do not match/,
    );

    // Sign out and back in with the new password.
    await userPage.getByTestId('user-menu-button').click();
    await userPage.getByTestId('menu-signout').click();
    await expect(userPage).toHaveURL(/\/login$/);
    await signIn(userPage, email, newPassword);
  } finally {
    await userContext.close();
  }
});
