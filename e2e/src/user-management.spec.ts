import { expect, test, type Page } from '@playwright/test';

test('System Administrator provisions Users and controls public registration', async ({ page, browser }) => {
  await signInOwner(page);

  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'vn_csrf')?.value;
  expect(csrf).toBeTruthy();
  const ownerTagResponse = await page.request.post('/api/tags', {
    data: { name: 'Owner-only tag' },
    headers: { 'x-csrf-token': csrf! },
  });
  expect(ownerTagResponse.status()).toBe(201);
  const ownerTagId = ((await ownerTagResponse.json()) as { tag: { id: string } }).tag.id;

  await page.goto('/ops');
  await expect(page.getByRole('heading', { name: /用户管理|Users/ })).toBeVisible();
  const enableRegistration = page.getByRole('button', { name: /开放公开注册|Enable public registration/ });
  await enableRegistration.click();
  await expect(page.getByText(/公开注册已开启|Public registration is enabled/).first()).toBeVisible();

  await page.getByLabel(/显示名|Display name/).fill('Provisioned');
  await page.getByLabel(/^邮箱|Email/).fill('provisioned@example.com');
  await page.getByLabel(/初始密码|Initial password/).fill('provisioned-password');
  await page.getByRole('button', { name: /创建用户|Create User/ }).click();
  await expect(page.locator('.user-row').filter({ hasText: 'provisioned@example.com' })).toContainText('Provisioned');
  await expect(page.getByRole('status').filter({ hasText: /个人工作空间已创建|Personal Workspace created/ })).toBeVisible();

  await page.getByTestId('user-menu-button').click();
  await page.getByTestId('menu-signout').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('link', { name: /注册用户|Register User/ }).click();
  await expect(page).toHaveURL(/\/register$/);
  await page.getByLabel(/显示名|Display name/).fill('Self Registered');
  await page.getByLabel(/^邮箱|Email/).fill('self-registered@example.com');
  await page.getByLabel(/^密码|Password/).fill('self-registered-password');
  await page.getByRole('button', { name: /注册|Register/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('current-user')).toHaveText('Self Registered');

  // Processing providers are instance configuration: they are not in Settings
  // at all, and the administration page stays closed to a plain member.
  await page.goto('/settings');
  await expect(page.getByRole('tab', { name: /处理供应商|Processing providers/ })).toHaveCount(0);
  await expect(page.locator('.provider-capability')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /实例管理|System administration/i })).toHaveCount(0);
  await page.goto('/ops?tab=providers');
  await expect(page).toHaveURL(/\/home$/);
  const secondUsersTags = await page.request.get('/api/tags');
  expect((await secondUsersTags.json() as { tags: unknown[] }).tags).toHaveLength(0);
  const crossUserEdit = await page.request.patch(`/api/tags/${ownerTagId}`, {
    data: { name: 'Stolen tag' },
    headers: { 'x-csrf-token': csrf! },
  });
  expect(crossUserEdit.status()).toBe(404);

  const isolatedContext = await browser.newContext();
  try {
    const isolatedPage = await isolatedContext.newPage();
    await isolatedPage.goto('/login');
    await expect(isolatedPage.getByRole('link', { name: /注册用户|Register User/ })).toBeVisible();
    await isolatedPage.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await isolatedPage.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await isolatedPage.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(isolatedPage).toHaveURL(/\/home$/);
    await expect(isolatedPage.getByTestId('current-user')).toHaveText('Owner');

    const ownerTags = (await (await isolatedPage.request.get('/api/tags')).json()) as { tags: Array<{ id: string }> };
    expect(ownerTags.tags.some((tag) => tag.id === ownerTagId)).toBe(true);
  } finally {
    await isolatedContext.close();
  }
});

async function signInOwner(page: Page) {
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
    await page.getByLabel(/^密码$|^Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
  }
  await expect(page).toHaveURL(/\/home$/);
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('administration tabs deep-link and render one panel at a time', async ({ page }) => {
  await signInOwner(page);

  // Deep link straight to the observability panel.
  await page.goto('/ops?tab=system');
  await expect(page.getByTestId('ops-tab-system')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: /服务健康|Service health/ })).toBeVisible();
  await expect(page.locator('.user-administration')).toHaveCount(0);

  // Processing providers moved here from Settings: they deep-link like the rest.
  await page.goto('/ops?tab=providers');
  await expect(page.getByTestId('ops-tab-providers')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.provider-capability').first()).toBeVisible();
  await expect(page.locator('.user-administration')).toHaveCount(0);

  // Switching tabs rewrites the URL, and an unknown tab falls back to users.
  await page.getByTestId('ops-tab-users').click();
  await expect(page).toHaveURL(/\/ops\?tab=users$/);
  await expect(page.locator('.user-administration')).toBeVisible();
  await page.goto('/ops?tab=nonsense');
  await expect(page.getByTestId('ops-tab-users')).toHaveAttribute('aria-selected', 'true');
});

test('User administration supports mobile filtering, recoverable errors and confirmed disable', async ({ page, browser }, testInfo) => {
  await page.context().addCookies([
    { name: 'vn_locale', value: 'en', url: testInfo.project.use.baseURL! },
    { name: 'vn_theme', value: 'dark', url: testInfo.project.use.baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInOwner(page);
  await page.goto('/ops');
  await expect(page.getByRole('combobox', { name: 'Interface language' })).toContainText('English');
  await expectNoOverflow(page);

  // A failed policy change must not visually enable/disable registration.
  await page.route('**/api/ops/registration', (route) => route.abort());
  await page.getByRole('button', { name: 'Disable public registration', exact: true }).click();
  await expect(page.locator('.user-administration').getByRole('alert')).toContainText('Network error');
  await expect(page.getByRole('button', { name: 'Disable public registration', exact: true })).toBeEnabled();
  await page.unroute('**/api/ops/registration');

  const longName = 'A very long display name to verify narrow screens and wrapping';
  await page.getByLabel('Display name', { exact: true }).fill(longName);
  await page.getByLabel('Email', { exact: true }).fill('owner@example.com');
  await page.getByLabel('Initial password', { exact: true }).fill('mobile-user-password');
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(page.getByLabel('Initial password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  await expect(page.locator('.user-administration').getByRole('alert')).toContainText('This email is already in use');
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue(longName);
  await page.getByLabel('Email', { exact: true }).fill('long-email-for-mobile-layout@example.com');
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  const row = page.locator('.user-row').filter({ hasText: 'long-email-for-mobile-layout@example.com' });
  await expect(row).toBeVisible();
  await expect(page.getByLabel('Initial password', { exact: true })).toBeEmpty();
  await expectNoOverflow(page);

  await page.getByLabel('Search name or email').fill('no-such-user');
  await expect(page.getByText('No matching Users.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Search name or email').fill('LONG-EMAIL-FOR-MOBILE');
  await expect(page.locator('.user-row')).toHaveCount(1);
  const disableButton = row.getByRole('button', { name: `Disable ${longName}`, exact: true });
  await disableButton.click();
  const dialog = page.getByRole('dialog', { name: 'Disable this User?' });
  await expect(dialog).toContainText('long-email-for-mobile-layout@example.com');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(disableButton).toBeFocused();
  await expect(row.locator('.user-status')).toHaveText('Active');

  await disableButton.click();
  await page.route('**/api/ops/users/*/disabled', (route) => route.fulfill({
    status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict' } }),
  }));
  await dialog.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Cannot disable this User');
  await expect(dialog).toBeVisible();
  await page.unroute('**/api/ops/users/*/disabled');
  await dialog.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(row.locator('.user-status')).toHaveText('Disabled');
  await page.getByTestId('user-status').click();
  await page.getByTestId('user-status-option-disabled').click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: `Enable ${longName}`, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'User enabled' })).toBeVisible();
  await expect(page.getByText('No matching Users.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(row.locator('.user-status')).toHaveText('Active');
  await expectNoOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('users-mobile-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expectNoOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('users-desktop-light.png'), fullPage: true });

  // Random password reset: confirmation dialog -> one-time secret -> login check.
  await row.getByRole('button', { name: `Reset password ${longName}`, exact: true }).click();
  const resetDialog = page.getByRole('dialog', { name: /Reset this User.s password/ });
  await expect(resetDialog).toContainText('long-email-for-mobile-layout@example.com');
  await resetDialog.getByRole('button', { name: 'Generate password', exact: true }).click();
  const resultDialog = page.getByRole('dialog', { name: 'Password reset' });
  await expect(resultDialog).toBeVisible();
  const generatedPassword = await page.getByTestId('reset-password-value').inputValue();
  expect(generatedPassword).toMatch(/^[A-Za-z0-9]{20}$/);
  await expect(page.getByTestId('reset-password-copy')).toBeVisible();
  await expect(resultDialog).toContainText('This password is shown only once');
  await resultDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(resultDialog).toBeHidden();

  // The returned secret replaces the old one end-to-end.
  const memberContext = await browser.newContext();
  try {
    // Prime the CSRF cookie the same way the browser would.
    await memberContext.request.get('/api/instance/status');
    const csrf = (await memberContext.cookies()).find((cookie) => cookie.name === 'vn_csrf')?.value;
    expect(csrf).toBeTruthy();
    const headers = { 'x-csrf-token': csrf! };
    const oldLogin = await memberContext.request.post('/api/auth/login', {
      headers,
      data: { email: 'long-email-for-mobile-layout@example.com', password: 'mobile-user-password' },
    });
    expect(oldLogin.status()).toBe(401);
    const newLogin = await memberContext.request.post('/api/auth/login', {
      headers,
      data: { email: 'long-email-for-mobile-layout@example.com', password: generatedPassword },
    });
    expect(newLogin.status()).toBe(200);
  } finally {
    await memberContext.close();
  }
});

test('Registration uses the current language and explains policy changes without losing form input', async ({ page, browser }, testInfo) => {
  await page.context().addCookies([{ name: 'vn_locale', value: 'en', url: testInfo.project.use.baseURL! }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/register');
  await expect(page.getByRole('combobox', { name: 'Interface language' })).toContainText('English');
  await page.getByLabel('Display name', { exact: true }).fill('Registration test');
  await page.getByLabel('Email', { exact: true }).fill('registration-ux@example.com');
  await page.getByLabel('Password', { exact: true }).fill('registration-test-password');
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await expectNoOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('register-mobile.png'), fullPage: true });

  // Keep the form open while a System Administrator closes registration.
  const adminContext = await browser.newContext();
  try {
    const adminPage = await adminContext.newPage();
    await signInOwner(adminPage);
    await adminPage.goto('/ops');
    await adminPage.getByRole('button', { name: /关闭公开注册|Disable public registration/ }).click();
    await expect(adminPage.getByRole('button', { name: /开放公开注册|Enable public registration/ })).toBeVisible();
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.locator('.auth-card').getByRole('alert')).toContainText('Public registration is closed');
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue('registration-ux@example.com');
    await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeDisabled();
    await page.getByRole('link', { name: 'Back to sign in' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('link', { name: 'Register User' })).toHaveCount(0);
    await page.getByLabel('Email', { exact: true }).fill('provisioned@example.com');
    await page.getByLabel('Password', { exact: true }).fill('provisioned-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/home$/);
  } finally {
    await adminContext.close();
  }
});
