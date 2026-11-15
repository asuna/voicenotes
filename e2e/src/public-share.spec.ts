import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const sharePath = '/share/ui-check?token=ui-test-token';
const apiPattern = '**/api/public/shares/ui-check?*';
const note = {
  title: '产品访谈：让阅读更专注',
  markdown: '## 核心结论\n\n先读摘要，再按需查阅完整转录稿。\n\n- 保留关键决策\n- 明确下一步行动\n\n### 待办事项\n\n- [x] 确认阅读布局\n- [ ] 验证移动端体验\n\n> 分享内容仅供阅读。\n\n| 主题 | 决策 |\n| --- | --- |\n| 阅读 | 优先展示摘要 |\n\n[参考资料](https://example.com/reference)\n\n![图片说明](https://example.com/tracker.png)\n\n<script>alert("unsafe")</script>',
};
const transcript = {
  language: 'zh',
  segments: [
    { startMs: 0, endMs: 8000, speaker: '林悦', text: '分享页面应该先呈现核心结论，让读者快速理解内容。' },
    { startMs: 8000, endMs: 17000, speaker: '陈默', text: '需要细节时，可以跳转到转录稿。时间戳也可以隐藏，方便连续阅读。' },
    { startMs: 3_661_000, endMs: 3_668_000, speaker: null, text: '保留下载能力，同时让工具栏更简洁。' },
  ],
};

async function mockContent(
  page: Page,
  content: { note: typeof note | null; transcript: typeof transcript; includeAudio?: boolean; durationMs?: number } = { note, transcript },
) {
  await page.route(apiPattern, (route) => route.fulfill({ json: content }));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return {
      page: document.documentElement.scrollWidth > width + 1,
      controls: [...document.querySelectorAll('main button, main select, main input, main nav a')]
        .filter((element) => element.getClientRects().length > 0)
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.left < -1 || rect.right > width + 1 ||
            (element.tagName === 'BUTTON' && element.scrollWidth > element.clientWidth + 1);
        }).map((element) => element.textContent),
    };
  });
  expect(overflow).toEqual({ page: false, controls: [] });
}

test('renders the note tab first, with safe Markdown and keyboard navigation', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith('https://example.com')) externalRequests.push(request.url()); });
  await mockContent(page);
  await page.goto(sharePath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(note.title);
  await expect(page.locator('#shared-note h3').first()).toHaveText('核心结论');
  await expect(page.locator('#shared-note table')).toContainText('优先展示摘要');
  await expect(page.locator('#shared-note input[type=checkbox]')).toHaveCount(2);
  await expect(page.locator('#shared-note input[type=checkbox]').first()).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: '已完成的待办事项', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '未完成的待办事项', exact: true })).not.toBeChecked();
  await expect(page.locator('#shared-note img, #shared-note script')).toHaveCount(0);
  expect(externalRequests).toEqual([]);
  await expect(page.getByRole('link', { name: '参考资料' })).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  // Tabs render only the active panel's content: the transcript tab starts hidden.
  await expect(page.locator('#shared-transcript')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
  // Switching tabs swaps the panel in place — no anchor scrolling.
  await page.getByRole('tab', { name: /转录稿/ }).click();
  await expect(page.locator('#shared-note')).toBeHidden();
  await expect(page.locator('#shared-transcript')).toBeVisible();
  await expect(page.locator('.public-transcript time').last()).toHaveText('1:01:01');
  await page.getByLabel('显示时间戳').uncheck();
  await expect(page.locator('.public-transcript time')).toHaveCount(0);
  await expect(page.locator('.public-transcript li')).toHaveCount(3);
});

for (const kind of ['note-only', 'transcript-only', 'empty', 'empty-bodies'] as const) {
  test(`supports ${kind} shares without treating them as invalid`, async ({ page }) => {
    await page.route(apiPattern, (route) => route.fulfill({ json: {
      note: kind === 'note-only' ? note : kind === 'empty-bodies' ? { title: '', markdown: '' } : null,
      transcript: kind === 'transcript-only' ? transcript : kind === 'empty-bodies' ? { language: null, segments: [] } : null,
    } }));
    await page.goto(sharePath);
    await expect(page.locator('article')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
    // Only the active tab's content mounts; the note tab is the default.
    if (kind === 'note-only' || kind === 'empty-bodies') {
      await expect(page.locator('#shared-note')).toBeVisible();
    } else {
      await expect(page.locator('#shared-note')).toBeHidden();
    }
    if (kind === 'transcript-only') {
      await expect(page.locator('#shared-transcript')).toBeVisible();
    } else {
      await expect(page.locator('#shared-transcript')).toBeHidden();
    }
    if (kind === 'empty') await expect(page.getByRole('heading', { name: '暂无分享内容' })).toBeVisible();
    if (kind === 'empty-bodies') {
      await expect(page.getByText('摘要暂无正文。')).toBeVisible();
      // Switching to the transcript tab swaps the empty-body panel in place.
      await page.getByRole('tab', { name: /转录稿/ }).click();
      await expect(page.locator('#shared-transcript')).toHaveCount(1);
      await expect(page.getByText('转录稿暂无片段。')).toBeVisible();
    }
    if (kind !== 'transcript-only') await expect(page.getByRole('button', { name: '下载转录稿' })).toHaveCount(0);
  });
}

test('keeps password form visible while unlocking, reports errors and unlocks both sections', async ({ page }) => {
  let finishUnlock: (() => void) | undefined;
  await page.route(apiPattern, async (route) => {
    const password = new URL(route.request().url()).searchParams.get('password');
    if (password === 'correct-password') {
      await new Promise<void>((resolve) => { finishUnlock = resolve; });
      await route.fulfill({ json: { note, transcript } });
    } else await route.fulfill({ status: password ? 403 : 401, json: { error: {} } });
  });
  await page.goto(sharePath);
  const input = page.getByLabel('访问密码', { exact: true });
  await expect(input).toBeFocused();
  await input.fill('wrong-password');
  await page.getByRole('button', { name: '查看内容' }).click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('main').getByRole('alert')).toContainText('密码不正确');
  await input.fill('correct-password');
  await page.getByRole('button', { name: '查看内容' }).click();
  await expect(page.getByRole('button', { name: '正在验证…' })).toBeDisabled();
  await expect(input).toBeVisible();
  await expect(page.locator('#shared-note')).toHaveCount(0);
  await expect.poll(() => Boolean(finishUnlock)).toBe(true);
  finishUnlock!();
  await expect(page.locator('#shared-note')).toBeVisible();
  // The transcript arrives under its own tab, swapped in in place.
  await page.getByRole('tab', { name: /转录稿/ }).click();
  await expect(page.locator('#shared-transcript')).toBeVisible();
});

test('distinguishes invalid, rate-limited and transient failures and supports retry', async ({ page }) => {
  let status = 503;
  await page.route(apiPattern, (route) => route.fulfill({ status, json: status === 200 ? { note, transcript } : { error: {} } }));
  await page.goto(sharePath);
  await expect(page.locator('main').getByRole('alert')).toContainText('连接出现问题');
  status = 429;
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('访问过于频繁');
  status = 200;
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(page.locator('#shared-note')).toBeVisible();
  status = 404;
  await page.reload();
  await expect(page.locator('main').getByRole('alert')).toContainText('请联系分享者');
  await expect(page.locator('#shared-note')).toHaveCount(0);
  await page.goto('/share/ui-check');
  await expect(page.locator('main').getByRole('alert')).toContainText('此分享链接无效');
  await expect(page.getByLabel('访问密码', { exact: true })).toHaveCount(0);
});

test('downloads all five transcript formats with password, pending and failure feedback', async ({ page }) => {
  const exports: string[] = [];
  let fail = true;
  let finishExport: (() => void) | undefined;
  await page.route(apiPattern, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.get('password')) return route.fulfill({ status: 401, json: { error: {} } });
    expect(query.get('password')).toBe('correct-password');
    const format = query.get('format');
    if (!format) return route.fulfill({ json: { note, transcript } });
    if (fail) return route.fulfill({ status: 500, json: { error: {} } });
    exports.push(format);
    if (format === 'md') await new Promise<void>((resolve) => { finishExport = resolve; });
    await route.fulfill({ contentType: 'application/octet-stream', body: 'export fixture' });
  });
  await page.goto(sharePath);
  await page.getByLabel('访问密码', { exact: true }).fill('correct-password');
  await page.getByRole('button', { name: '查看内容' }).click();
  // Export controls live in the transcript tab; switch to it first.
  await page.getByRole('tab', { name: /转录稿/ }).click();
  await page.getByRole('button', { name: '下载转录稿' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('导出失败');
  fail = false;
  for (const format of ['md', 'txt', 'pdf', 'docx', 'srt']) {
    await page.getByTestId('share-export-format').click();
    await page.getByTestId(`share-export-format-option-${format}`).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '下载转录稿' }).click();
    if (format === 'md') {
      await expect(page.getByRole('button', { name: '正在准备…' })).toBeDisabled();
      await expect.poll(() => Boolean(finishExport)).toBe(true);
      finishExport!();
    }
    expect((await download).suggestedFilename()).toBe(`transcript.${format}`);
  }
  expect(exports).toEqual(['md', 'txt', 'pdf', 'docx', 'srt']);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
});

test('fits desktop and narrow mobile in both locales and themes', async ({ page, baseURL }, testInfo) => {
  await mockContent(page);
  for (const view of [
    { width: 1440, locale: 'zh', theme: 'light' },
    { width: 768, locale: 'en', theme: 'dark' },
    { width: 390, locale: 'zh', theme: 'dark' },
    { width: 320, locale: 'en', theme: 'light' },
  ]) {
    await page.setViewportSize({ width: view.width, height: 900 });
    await page.context().addCookies([
      { name: 'vn_locale', value: view.locale, url: baseURL! },
      { name: 'vn_theme', value: view.theme, url: baseURL! },
    ]);
    await page.goto(sharePath);
    await expect(page.locator('#shared-note')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', view.theme);
    // Export controls live in the transcript tab; switch before measuring them.
    await page.getByRole('tab', { name: /转录稿|Transcript/ }).click();
    await expect(page.locator('#shared-transcript')).toBeVisible();
    await expectNoOverflow(page);
    const formatBounds = await page.locator('#share-export-format').boundingBox();
    expect(formatBounds!.width).toBeGreaterThan(120);
    await page.screenshot({ path: testInfo.outputPath(`share-${view.width}-${view.theme}.png`), fullPage: true });
  }
});

test('shows the in-app player only when the share includes audio', async ({ page }, testInfo) => {
  // Default payload: no player bar anywhere on the page.
  await mockContent(page);
  await page.goto(sharePath);
  await page.getByRole('tab', { name: /转录稿|Transcript/ }).click();
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.locator('.public-share-footer')).not.toContainText(/可播放原始录音|can be played/);
  // Without audio the rows are plain text: no seek buttons, no highlight.
  await expect(page.locator('#shared-transcript .public-transcript-time')).toHaveCount(0);
  await expect(page.locator('#shared-transcript .public-transcript li.is-active')).toHaveCount(0);

  // With includeAudio the transcript tab hosts the same player bar as the app
  // (transport + waveform), pointed at the authenticated share audio endpoint.
  await mockContent(page, { note, transcript, includeAudio: true, durationMs: 3_668_000 });
  // The audio element preloads metadata; serve the request the player fires.
  await page.route('**/api/public/shares/ui-check/audio?*', (route) =>
    route.fulfill({ status: 200, contentType: 'audio/wav', path: join(import.meta.dirname, '../fixtures/meeting-recording.wav') }));
  await page.goto(sharePath);
  // The player bar sits above the tab strip and stays put on every tab.
  const player = page.getByTestId('player');
  await expect(player).toBeVisible();
  await page.getByRole('tab', { name: /转录稿|Transcript/ }).click();
  await expect(player).toBeVisible();
  await expect(player.getByTestId('player-clock')).toContainText(/\d+:\d{2} \/ \d+:\d{2}/);
  await expect(player.getByTestId('waveform')).toBeVisible();
  const audio = page.locator('article audio');
  await expect(audio).toHaveAttribute('src', /\/api\/public\/shares\/ui-check\/audio\?token=ui-test-token/);
  await expect(page.locator('.public-share-footer')).toContainText(/可播放原始录音|can be played/);

  // Clicking a timestamp seeks the shared playhead and highlights the row.
  const firstRow = page.locator('#shared-transcript .public-transcript li').nth(0);
  await firstRow.locator('.public-transcript-time').click();
  await expect(firstRow).toHaveClass(/is-active/);
  await page.screenshot({ path: testInfo.outputPath('share-audio-player.png'), fullPage: true });
});
