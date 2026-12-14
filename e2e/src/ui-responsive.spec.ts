import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Runs against global-setup's disposable Postgres/Redis, never the deployed instance.
async function login(page: Page) {
  await page.goto('/login');
  try {
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com', { timeout: 8000 });
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click({ timeout: 8000 });
    await expect(page).toHaveURL(/\/home$/);
  } catch (error) {
    console.log('LOGIN DEBUG url=', page.url());
    throw error;
  }
}

async function expectNoOverflow(page: Page) {
  page.on('console', (message) => {
    if (message.text().startsWith('OVERFLOW-GEO')) console.log(message.text());
  });

  async function measure(): Promise<{ page: boolean; controls: string[] }> {
    // Let enter animations and viewport-resize relayouts settle before measuring.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))),
    );
    return page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      // Controls inside horizontally scrollable containers (e.g. the sessions
      // table on narrow screens) scroll with their container — not overflow.
      const inScrollX = (element: Element): boolean => {
        let node: Element | null = element;
        while (node && node.tagName !== 'MAIN') {
          const oy = getComputedStyle(node).overflowX;
          if (oy === 'auto' || oy === 'scroll' || oy === 'hidden') return true;
          node = node.parentElement;
        }
        return false;
      };
      const controls = [...document.querySelectorAll('main input, main select, main textarea, main button, main summary, nav a')]
        .filter((element) => element.getClientRects().length > 0 && !element.closest('[data-testid="app-sidebar"]'))
        .filter((element) => {
          if (inScrollX(element)) return false;
          const rect = element.getBoundingClientRect();
          return rect.left < -1 || rect.right > width + 1 ||
            ((element.tagName === 'BUTTON' || element.tagName === 'SUMMARY') && element.scrollWidth > element.clientWidth + 1);
        })
        .map((element) => element.outerHTML.slice(0, 160));
      return { page: document.documentElement.scrollWidth > width + 1, controls };
    });
  }

  // One measurement retry: transient mid-relayout states can flag controls
  // that are fine once layout settles.
  let overflow = await measure();
  if (overflow.controls.length > 0 || overflow.page) {
    await page.waitForTimeout(300);
    overflow = await measure();
  }
  expect(overflow).toEqual({ page: false, controls: [] });
}

// Regression: the shell is h-dvh overflow-hidden, so every page must own a
// working scroll container at narrow widths (settings/ops once clipped hard).
test('pages scroll at narrow viewports (settings and home)', async ({ page }) => {
  await login(page);
  await preferences(page, viewports[3]); // 390x844
  // Provider forms are the tallest administration tab, so they exercise the scroll guard.
  for (const path of ['/home', '/ops?tab=providers']) {
    await page.goto(path);
    const scrolled = await page.evaluate(() => {
      const root = document.getElementById('main-content');
      if (!root) return -1;
      const candidates = [root, ...root.querySelectorAll<HTMLElement>('*')];
      for (const element of candidates) {
        const overflowY = getComputedStyle(element).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 2) {
          element.scrollTop = 120;
          return element.scrollTop;
        }
      }
      return -1;
    });
    expect(scrolled, `${path} has no usable scroll container`).toBeGreaterThan(0);
  }
});

// Regression: phones must never scroll sideways. Tables become stacked cards and
// long labels truncate, so no container should need horizontal scrolling and the
// document must fit the viewport exactly.
test('no page scrolls sideways on mobile', async ({ page }) => {
  await login(page);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const route of ['/home', '/sessions', '/settings', '/settings?tab=workspace', '/ops']) {
      await page.goto(route);
      const result = await page.evaluate(() => {
        const clientWidth = document.documentElement.clientWidth;
        const scrollers = [...document.querySelectorAll<HTMLElement>('main *')]
          .filter((element) => {
            if (element.getBoundingClientRect().width === 0) return false;
            const style = getComputedStyle(element);
            const scrollX = style.overflowX === 'auto' || style.overflowX === 'scroll';
            return scrollX && element.scrollWidth > element.clientWidth + 1;
          })
          .map((element) => `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 32)}`)
          .slice(0, 5);
        return { clientWidth, docScrollWidth: document.documentElement.scrollWidth, scrollers };
      });
      expect(result.scrollers, `${width} ${route} scrolls sideways`).toEqual([]);
      expect(result.docScrollWidth, `${width} ${route} is wider than the viewport`).toBeLessThanOrEqual(
        result.clientWidth + 1,
      );
    }
  }
});

const viewports = [
  { width: 1440, height: 1000, locale: 'zh', theme: 'light' },
  { width: 1024, height: 900, locale: 'en', theme: 'light' },
  { width: 768, height: 1024, locale: 'zh', theme: 'dark' },
  { width: 390, height: 844, locale: 'en', theme: 'dark' },
  { width: 320, height: 740, locale: 'en', theme: 'dark' },
  { width: 320, height: 740, locale: 'zh', theme: 'light' },
] as const;

async function preferences(page: Page, view: typeof viewports[number]) {
  await page.setViewportSize({ width: view.width, height: view.height });
  const url = new URL(page.url()).origin;
  await page.context().addCookies([
    { name: 'vn_locale', value: view.locale, url },
    { name: 'vn_theme', value: view.theme, url },
  ]);
}

test('authentication is responsive and the keyboard skip link reaches the form surface', async ({ page }, testInfo) => {
  await page.goto('/login');
  for (const view of viewports) {
    await preferences(page, view);
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`login-${view.width}-${view.theme}.png`), fullPage: true });
  }
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
});

// Regression: the sessions workspace renders its own merged sidebar (nav +
// session list in one column) instead of the standalone rail. Both must keep
// the same width so switching between /home and /sessions never shifts the
// content column.
test('the left column keeps one width across home and sessions', async ({ page }) => {
  await login(page);
  await preferences(page, viewports[0]); // 1440x1000

  await page.goto('/home');
  const rail = await page.getByTestId('app-sidebar').boundingBox();

  await page.goto('/sessions');
  const merged = await page.getByTestId('sessions-sidebar').boundingBox();

  expect(rail?.width, 'standalone rail is missing on /home').toBeGreaterThan(0);
  expect(merged?.width, 'merged sidebar is missing on /sessions').toBe(rail?.width);
});
test('workspace pages and notifications fit desktop, tablet and narrow mobile in both themes', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await login(page);
  for (const view of viewports) {
    await preferences(page, view);
    for (const route of ['/home', '/sessions', '/settings', '/settings?tab=workspace', '/ops']) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme);
      // Narrow viewports hide the sidebar behind a hamburger drawer.
      const mobile = view.width < 768;
      if (mobile) await page.getByTestId('sidebar-menu-button').click();
      await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(4);
      await expectNoOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`${route.slice(1).replace(/[/?=]/g, '-')}-${view.width}-${view.theme}.png`), fullPage: true });
      if (mobile) {
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('sidebar-backdrop')).toBeHidden();
      }
    }
    await page.getByTestId('notifications-button').click();
    const panel = page.getByTestId('notifications-panel');
    await expect(panel).toBeVisible();
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(view.width);
    await page.getByTestId('notifications-button').click();
    await expect(panel).toBeHidden();
  }
});

test('mobile notifications open above the home recorder without collapsing it', async ({ page }) => {
  await login(page);
  await preferences(page, viewports[3]); // 390x844
  await page.goto('/home');
  await page.getByTestId('home-recorder-toggle').click();
  await expect(page.getByTestId('home-recorder-panel')).toBeVisible();
  await page.getByTestId('notifications-button').click();
  const panel = page.getByTestId('notifications-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('home-recorder-panel')).toBeVisible();
  const bounds = await panel.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(54);
  const panelOnTop = await page.evaluate(() => {
    const node = document.querySelector('[data-testid="notifications-panel"]');
    if (!(node instanceof HTMLElement)) return false;
    const rect = node.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 16);
    return hit instanceof Node && node.contains(hit);
  });
  expect(panelOnTop).toBe(true);
  await page.mouse.click(4, 830);
  await expect(panel).toBeHidden();
});

test('session detail preserves title, note, transcript, preview and export interactions on mobile', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await login(page);
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  expect(mockBase).toBeTruthy();
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'vn_csrf')!.value;
  for (const config of [
    { capability: 'transcription', model: 'whisper-1' },
    { capability: 'summary', model: 'gpt-4o-mini' },
  ]) {
    const response = await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': decodeURIComponent(csrf) },
      data: { scope: 'instance', provider: 'openai', baseUrl: `${mockBase}/openai/v1`, credential: 'good-key', ...config },
    });
    expect(response.ok()).toBe(true);
  }
  await page.goto('/home');
  await page.getByLabel(/选择文件|Choose file/).setInputFiles({
    name: 'responsive-review.wav',
    mimeType: 'audio/wav',
    buffer: await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav')),
  });
  await page.getByRole('button', { name: /上传录音|Upload recording/ }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
  await expect(page.getByTestId('note')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
  await expect(page.getByTestId('transcript')).toBeVisible();
  const url = page.url();
  for (const view of viewports) {
    await preferences(page, view);
    await page.goto(url);
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note')).toBeVisible();
    await expectNoOverflow(page);
    if (view.width === 390) {
      // Regression: the shell is h-dvh overflow-hidden and the reading pane
      // is a flex child — without min-h-0 it grew to content height and the
      // whole detail page was unscrollable on narrow screens.
      const scrolled = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="session-reading"]');
        if (!root) return -1;
        const scrollables = [...root.querySelectorAll<HTMLElement>('*')].filter((el) => {
          const oy = getComputedStyle(el).overflowY;
          return oy === 'auto' || oy === 'scroll';
        });
        if (scrollables.length === 0) return -1;
        const el = scrollables[0]!;
        const marker = document.createElement('div');
        marker.style.height = '2000px';
        el.appendChild(marker);
        el.scrollTop = 1500;
        const ok = el.scrollTop > 0;
        marker.remove();
        el.scrollTop = 0;
        return ok ? 1 : -1;
      });
      expect(scrolled, 'session detail must have a working scroll container').toBe(1);
      // Mobile actions live in the multi-level ⋯ menu; inline buttons hide.
      await expect(page.getByTestId('session-move')).toBeHidden();
      await expect(page.getByTestId('session-delete')).toBeHidden();
      await expect(page.getByTestId('session-tags').locator('.tag-create input')).toBeHidden();
      await page.getByTestId('session-more').click();
      const menu = page.getByTestId('session-mobile-menu');
      await expect(menu).toBeVisible();
      await menu.getByTestId('menu-edit-tags').click();
      await expect(page.getByTestId('menu-tags-back')).toBeVisible();
      await page.getByTestId('menu-tags-back').click();
      await menu.getByTestId('menu-edit-title').click();
      await expect(page.getByTestId('session-title-input')).toBeVisible();
      await page.getByTestId('session-title-cancel').click();
    }

    await page.screenshot({ path: testInfo.outputPath(`detail-${view.width}-${view.theme}.png`), fullPage: true });
  }
  // The last viewport is 320px wide. Exercise the editing states, not just read mode.
  // Below lg every action lives in the multi-level ⋯ menu.
  await page.getByTestId('session-more').click();
  let menu = page.getByTestId('session-mobile-menu');
  await menu.getByTestId('menu-edit-title').click();
  const title = '响应式界面回归验证 · Long voice session title without losing any existing controls';
  await page.getByTestId('session-title-input').fill(title);
  await expectNoOverflow(page);
  await page.getByTestId('session-title-save').click();
  await expect(page.getByTestId('session-title')).toHaveText(title);
  await expectNoOverflow(page);

  await page.getByTestId('note-edit').click();
  await expectNoOverflow(page);
  await page.getByTestId('note-body-input').fill('## Responsive notes\n- Preserved editing behavior');
  await page.getByTestId('note-save').click();
  await expect(page.getByTestId('note-markdown')).toContainText('Preserved editing behavior');

  const longTag = 'ResponsiveTag'.repeat(4);
  await page.getByTestId('session-more').click();
  menu = page.getByTestId('session-mobile-menu');
  await menu.getByTestId('menu-edit-tags').click();
  await menu.getByTestId('menu-tag-new-toggle').click();
  await menu.getByTestId('menu-tag-new').fill(longTag);
  await menu.getByTestId('menu-tag-add').click();
  await expect(menu.locator('[role="menuitemcheckbox"]', { hasText: 'ResponsiveTag' }).first()).toBeVisible();
  await expectNoOverflow(page);
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
  await page.locator('.speaker-filter-option').first().dblclick();
  await page.getByTestId('speaker-rename-input').fill('SpeakerWithALongDisplayName'.repeat(3));
  await page.locator('.speaker-filter-rename').getByRole('button', { name: /保存|Save/ }).click();
  await expect(page.getByTestId('speaker-rename-input')).toBeHidden();
  await expectNoOverflow(page);

  const transcript = page.getByTestId('transcript');
  await transcript.getByRole('button', { name: /^编辑$|^Edit$/ }).first().click();
  await expectNoOverflow(page);
  await transcript.locator('.segment-edit-form').getByRole('button', { name: /取消|Cancel/ }).click();

  // Tab panes are exclusive: switching tabs hides the other pane.
  await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
  await expect(page.getByTestId('note')).toBeVisible();
  await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
  await expect(page.getByTestId('note')).toBeHidden();
  await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
  await expect(page.getByTestId('note')).toBeVisible();
  await page.getByTestId('note-regenerate').click();
  await expect(page.getByTestId('note-preview')).toBeVisible({ timeout: 30_000 });
  await expectNoOverflow(page);
  await page.getByTestId('note-preview-reject').click();
  await expect(page.getByTestId('note-preview')).toBeHidden();

  await page.getByTestId('export-options').locator('summary').click();
  await expect(page.getByTestId('export-format')).toBeVisible();
  await expectNoOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('detail-320-editing-and-export.png'), fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByTestId('export-submit').click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
});

test('session filtering still uses the existing GET query contract without JavaScript', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  await page.goto(`${baseURL}/login`);
  await login(page);
  const state = await page.context().storageState();
  const context = await browser.newContext({ javaScriptEnabled: false, storageState: state, viewport: { width: 390, height: 844 } });
  const noJs = await context.newPage();
  await noJs.goto(`${baseURL}/sessions`);
  await noJs.getByLabel(/搜索标题、转录或摘要|Search title, transcript, or note/).fill('responsive-review');
  await noJs.getByRole('button', { name: /筛选|Filter/ }).click();
  await expect(noJs).toHaveURL(/q=responsive-review/);
  await expectNoOverflow(noJs);
  await context.close();
  await page.close();
});
