import { expect, test } from '@playwright/test';

test('System Administrator provisions Users and controls public registration', async ({ page, browser }) => {
  await page.goto('/login');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/ops');
  await expect(page.getByRole('heading', { name: /用户管理|Users/ })).toBeVisible();
  const enableRegistration = page.getByRole('button', { name: /开放公开注册|Enable public registration/ });
  await enableRegistration.click();
  await expect(page.getByText(/公开注册已开启|Public registration is enabled/).first()).toBeVisible();

  await page.getByLabel(/显示名|Display name/).fill('Provisioned');
  await page.getByLabel(/^邮箱|Email/).fill('provisioned@example.com');
  await page.getByLabel(/初始密码|Initial password/).fill('provisioned-password');
  await page.getByRole('button', { name: /创建 User|Create User/ }).click();
  await expect(page.getByText(/Provisioned · provisioned@example.com/)).toBeVisible();

  await page.getByRole('button', { name: /退出登录|Sign out/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('link', { name: /创建账号|Create account/ }).click();
  await expect(page).toHaveURL(/\/register$/);
  await page.getByLabel(/显示名|Display name/).fill('Self Registered');
  await page.getByLabel(/^邮箱|Email/).fill('self-registered@example.com');
  await page.getByLabel(/^密码|Password/).fill('self-registered-password');
  await page.getByRole('button', { name: /注册|Register/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('current-user')).toHaveText('Self Registered');

  const isolatedContext = await browser.newContext();
  try {
    const isolatedPage = await isolatedContext.newPage();
    await isolatedPage.goto('/login');
    await expect(isolatedPage.getByRole('link', { name: /创建账号|Create account/ })).toBeVisible();
    await isolatedPage.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await isolatedPage.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await isolatedPage.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(isolatedPage).toHaveURL(/\/home$/);
    await expect(isolatedPage.getByTestId('current-user')).toHaveText('Owner');
  } finally {
    await isolatedContext.close();
  }
});
