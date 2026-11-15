import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

/**
 * Initializes the instance through the API when the suite runs standalone.
 * Uses the context-scoped request so cookies stay shared with the browser.
 */
async function ensureInitialized(page: import('@playwright/test').Page): Promise<void> {
  // Driven through the real UI so cookies and CSRF handling stay browser-native.
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return; // already initialized
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

async function currentCsrf(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(
    () =>
      decodeURIComponent(
        document.cookie
          .split('; ')
          .find((row) => row.startsWith('vn_csrf='))
          ?.split('=')[1] ?? '',
      ),
  );
}

/**
 * The recent-sessions share button opens the share settings inline as a shadcn
 * Popover instead of navigating to the session detail share tab: optional
 * password and expiry, one-time link display, existing links with revoke.
 */
test.describe('recent-sessions inline share popover', () => {
  test('creates and revokes a share link from the home list without navigating', async ({
    page,
  }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    await ensureInitialized(page);
    if (!page.url().includes('/home')) {
      await page.goto('/login');
      await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
      await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
      await page.getByRole('button', { name: /登录|Sign in/ }).click();
    }
    await expect(page).toHaveURL(/\/home$/);

    // Uploads stay disabled until a transcription provider is configured.
    await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: {
        scope: 'instance',
        capability: 'transcription',
        provider: 'openai',
        model: 'whisper-1',
        baseUrl: `${mockBase}/openai/v1`,
        credential: 'good-key',
      },
    });
    // The already-rendered upload card has a stale `configured` state.
    await page.goto('/home');

    // Seed one session
    // depend on transcription state, so we start the upload and move on.
    const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
    await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
    await expect(page.getByTestId('file-meta')).toContainText('meeting-recording.wav');
    await page.getByTestId('upload-options-button').click();
    await page.getByTestId('upload-start').click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    const sessionId = new URL(page.url()).pathname.split('/').pop()!;

    // Back on the dashboard, the row's share button opens the popover inline.
    await page.goto('/home');
    const share = page.getByTestId(`session-share-${sessionId}`);
    await expect(share).toBeVisible();
    await share.click();
    const panel = page.getByTestId(`session-share-panel-${sessionId}`);
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/home$/); // still the dashboard — no tab navigation

    // Optional password + expiry, then create.
    await panel.getByLabel(/访问密码|Access password/).fill('share-pass-123');
    await panel.getByLabel(/有效期|Expires at/).fill('2030-01-01T10:30');
    // Opt in to audio access; the list should flag it with 🔊.
    await page.getByTestId(`session-share-audio-${sessionId}`).check();
    await page.getByTestId(`session-share-create-${sessionId}`).click();

    const linkRow = page.getByTestId(`session-share-link-${sessionId}`);
    await expect(linkRow).toBeVisible();
    const link = linkRow.getByLabel(/分享链接已创建|Share link created/);
    await expect(link).toHaveValue(/\/share\/[0-9a-f-]{36}\?token=/);
    // The share list refreshes inside the popover: active, password-protected.
    await expect(panel.getByText(/访问次数|Views/)).toBeVisible();
    await expect(panel).toContainText('🔒');
    await expect(panel).toContainText('🔊');
    const revoke = panel.getByRole('button', { name: /撤销|Revoke/ });
    await expect(revoke).toBeVisible();

    // The public audio endpoint honors the opt-in: the link URL carries the
    // one-time token, the audio stream needs the password too.
    const shareUrl = new URL(await link.inputValue());
    const shareId = shareUrl.pathname.split('/').pop()!;
    const token = shareUrl.searchParams.get('token')!;
    const list = await (await page.request.get(`/api/sessions/${sessionId}/shares`)).json() as {
      shares: Array<{ includeAudio: boolean }>;
    };
    expect(list.shares[0]!.includeAudio).toBe(true);
    const denied = await page.request.get(`/api/public/shares/${shareId}/audio?token=${encodeURIComponent(token)}`);
    expect(denied.status()).toBe(401);
    const allowed = await page.request.get(
      `/api/public/shares/${shareId}/audio?token=${encodeURIComponent(token)}&password=share-pass-123`,
    );
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()['content-type']).toBe('audio/wav');
    // Revoke from the same popover; the status flips without any navigation.
    await revoke.click();
    await expect(panel.getByText(/已撤销|Revoked/)).toBeVisible();
    await expect(panel.getByRole('button', { name: /撤销|Revoke/ })).toHaveCount(0);

    // Escape closes the popover; we stay on the dashboard.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL(/\/home$/);
  });
});
