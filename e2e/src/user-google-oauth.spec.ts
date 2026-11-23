import { expect, test, type Page } from '@playwright/test';

/**
 * Google sign-in, end to end as a person sees it: a System Administrator saves
 * a client id/secret on the operations page, the signed-out login page grows a
 * Google button, and a failure code from the OAuth redirect renders as a
 * message. The real Google consent screen is out of scope for this suite; the
 * API suite drives the code exchange against a fake provider.
 */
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

test('a System Administrator turns Google sign-in on and off', async ({ page }) => {
  await signInOwner(page);

  await page.goto('/ops?tab=users');
  const panel = page.getByRole('region', { name: /Google 登录|Google sign-in/ });
  await expect(panel).toBeVisible();
  // From a clean instance the panel says Google is not configured yet.
  await expect(panel.getByText(/尚未配置凭证|No credentials are configured/)).toBeVisible();

  await page.getByLabel(/^Client ID$/).fill('e2e-client-id.apps.googleusercontent.com');
  await page.getByLabel(/^Client Secret$|^Client secret$/).fill('e2e-client-secret');
  await panel.getByRole('button', { name: /^保存$|^Save$/ }).click();
  await expect(page.getByTestId('google-oauth-feedback')).toHaveText(/已保存|Saved\./);
  await expect(panel.getByText(/已保存在此实例中|saved on this instance/)).toBeVisible();
  // The read-only redirect URI is the one to register in the Google console.
  await expect(page.getByLabel(/授权重定向 URI|Authorized redirect URI/)).toHaveValue(
    /\/api\/auth\/google\/callback$/,
  );

  // The signed-out login page now offers Google as a full-page navigation.
  await page.context().clearCookies();
  await page.goto('/login');
  const googleButton = page.getByTestId('google-signin');
  await expect(googleButton).toBeVisible();
  await expect(googleButton).toHaveAttribute('href', '/api/auth/google/start');

  // Failure codes from the OAuth round-trip are rendered, not ignored.
  await page.goto('/login?error=google_registration_disabled');
  await expect(page.locator('main .error-banner')).toHaveText(
    /没有账号，且公开注册已关闭|No account uses that Google email/,
  );

  // Turning it off hides the button again.
  await signInOwner(page);
  await page.goto('/ops?tab=users');
  await page.getByLabel(/启用 Google 登录|Enable Google sign-in/).uncheck();
  await panel.getByRole('button', { name: /^保存$|^Save$/ }).click();
  await expect(page.getByTestId('google-oauth-feedback')).toHaveText(/已保存|Saved\./);

  await page.context().clearCookies();
  await page.goto('/login');
  await expect(page.getByTestId('google-signin')).toHaveCount(0);

  // Leave the instance as found so later specs start from a clean state.
  await signInOwner(page);
  await page.goto('/ops?tab=users');
  await page.getByRole('button', { name: /清除此处配置|Clear these settings/ }).click();
  await expect(page.getByTestId('google-oauth-feedback')).toHaveText(/已清除|Cleared/);
});
