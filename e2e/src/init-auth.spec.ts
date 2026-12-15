import { expect, test } from '@playwright/test';

/**
 * Ticket 01 acceptance, driven through the deployed app the way a user sees
 * it: real browser, real API behind the web origin, real PostgreSQL/Redis.
 */
test.describe('initialization, login, and workspace shell', () => {
  test('uninitialized instance redirects to the one-time initialization page', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/init$/);
    await expect(page.getByRole('heading', { name: /初始化 Voice Notes|Initialize Voice Notes/ })).toBeVisible();
  });

  test('initialization creates the account, signs in, and lands in the workspace', async ({
    page,
  }) => {
    await page.goto('/init');
    await page.getByLabel(/显示名|Display name/).fill('Owner');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('current-user')).toHaveText('Owner');
    // Shell nav contains home, sessions, ask and settings, with no standalone todos area.
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link')).toHaveCount(4);
    await expect(nav.getByRole('link', { name: '首页' })).toBeVisible();
    await expect(nav.getByRole('link', { name: /问答|Ask AI/ })).toBeVisible();
  });

  test('initialization cannot run twice', async ({ page }) => {
    await page.goto('/init');
    // The one-time page redirects away once the instance exists.
    await expect(page).toHaveURL(/\/(login|home)/);
  });

  test('logout revokes the session and protected pages redirect to login', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.getByTestId('user-menu-button').click();
    await page.getByTestId('menu-signout').click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/home');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('wrong password shows a stable error; login succeeds with correct credentials', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('definitely-wrong-password');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page.locator('.error-banner')).toContainText(/不正确|incorrect/);

    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('interface language switches between Chinese and English', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.getByRole('group', { name: /界面语言|Interface language/ }).getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Home' })).toBeVisible();

    await page
      .getByRole('group', { name: /界面语言|Interface language/ })
      .getByRole('button', { name: '中文' })
      .click();
    await expect(page.getByRole('navigation').getByRole('link', { name: '首页' })).toBeVisible();
  });

  test('theme switch applies dark theme without reload', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.getByRole('group', { name: /主题|Theme/ }).getByRole('button', { name: /深色|Dark/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('group', { name: /主题|Theme/ }).getByRole('button', { name: /浅色|Light/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(page.getByRole('group', { name: /主题|Theme/ })).toBeHidden();
    const mobileToggle = page.getByTestId('theme-toggle-mobile');
    await expect(mobileToggle).toBeVisible();
    await mobileToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await mobileToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('keyboard users can reach the skip link and nav via Tab', async ({ page }) => {
    await page.goto('/login');
    // First Tab reveals the skip link.
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();

    // Log in and verify focus-visible outlines exist in the stylesheet contract.
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
    const outline = await page.evaluate(() => {
      const rules: string[] = [];
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of Array.from(sheet.cssRules)) {
            rules.push(rule.cssText);
          }
        } catch {
          // cross-origin sheet
        }
      }
      return rules.some((text) => text.includes(':focus-visible'));
    });
    expect(outline).toBe(true);
  });

  test('narrow viewport keeps the shell usable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
    // Narrow viewports hide the sidebar behind a hamburger; the drawer
    // opens over the page and Escape closes it.
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: /首页|Home/ })).toBeHidden();
    await page.getByTestId('sidebar-menu-button').click();
    await expect(nav.getByRole('link', { name: /首页|Home/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav.getByRole('link', { name: /首页|Home/ })).toBeHidden();
  });

  test('the sidebar shows the product version and its changelog with commits', async ({ page, baseURL }) => {
    // Runs standalone too: initialize the instance when this test is selected
    // without the earlier initialization case.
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

    const trigger = page.getByTestId('release-info-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText(/^v\d+\.\d+\.\d+$/);

    await trigger.click();
    const panel = page.getByTestId('release-info');
    await expect(panel).toBeVisible();
    // Every release entry names the commit that shipped it.
    await expect(panel.getByTestId('release-entry').first()).toBeVisible();
    await expect(panel.getByTestId('release-commit').first()).toHaveText(/^[0-9a-f]{7,}$/);
    await expect(panel).toContainText(/Changelog|更新记录/);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const releaseCommit = panel.getByTestId('release-commit').first();
    const commitHash = (await releaseCommit.innerText()).trim();
    await releaseCommit.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(commitHash);

    const zhEntry = await panel.getByTestId('release-entry').first().innerText();
    // Changelog entries follow the UI language: bilingual releases must change
    // text when the locale switches (a regression that showed English in zh).
    await page.context().addCookies([{ name: 'vn_locale', value: 'en', url: baseURL! }]);
    await page.reload();
    await trigger.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('release-entry').first()).toBeVisible();
    const enEntry = await panel.getByTestId('release-entry').first().innerText();
    expect(enEntry).not.toBe(zhEntry);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });
});
