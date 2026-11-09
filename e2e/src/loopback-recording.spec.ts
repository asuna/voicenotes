import { expect, test } from '@playwright/test';

/**
 * Initializes the instance through the API when the suite runs standalone.
 * Uses the context-scoped request so cookies stay shared with the browser.
 */
async function ensureInitialized(page: import('@playwright/test').Page): Promise<void> {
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
 * The suite as a whole sits just under the login rate limit (20 / 5 min per
 * IP, one fresh browser context per test). This spec authenticates exactly
 * once in beforeAll and injects the captured session cookies in beforeEach —
 * storageState is not an option because Playwright validates it when the
 * context fixture is created, before beforeAll could produce the file.
 */
interface CapturedCookie {
  name: string;
  value: string;
}

let sessionCookies: CapturedCookie[] | null = null;

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);
  }
  sessionCookies = (await context.cookies()).map(({ name, value }) => ({ name, value }));
  await context.close();
});

test.beforeEach(async ({ page }) => {
  if (!sessionCookies) throw new Error('login in beforeAll did not capture session cookies');
  await page.context().addCookies(
    sessionCookies.map((cookie) => ({ ...cookie, domain: '127.0.0.1', path: '/' })),
  );
});

/**
 * Replaces getDisplayMedia with a synthetic loopback source so the recorder
 * component runs its real capture → MediaRecorder → live-upload logic while
 * the "screen share" is a generated oscillator track (real Opus bytes, no
 * microphone or desktop permissions needed).
 */
async function fakeLoopbackAudio(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        if (context.state === 'suspended') await context.resume();
        const oscillator = context.createOscillator();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        return destination.stream;
      },
    });
  });
}

// Headless Chromium keeps autoplay-restricted contexts suspended; the fake
// loopback oscillator needs a running AudioContext to emit frames.
test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } });

test.describe('loopback recording (系统环回内录)', () => {
  test('records, streams chunks live, and completes into a voice session', async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    await page.goto('/home');
    const save = await page.request.put('/api/settings/provider-configs', {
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
    expect(await save.text()).toContain('"hasCredential":true');

    await fakeLoopbackAudio(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: /内录系统声音|Record system audio/ })).toBeVisible();

    await page.getByRole('button', { name: /开始内录|Start recording/ }).click();

    // Recording state appears with a running timer.
    await expect(page.locator('.loopback-live')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.loopback-timer')).toContainText(/\d{2}:\d{2}/);

    // Chunks are streamed while recording (timeslice 5s) — not only at stop.
    // Zero bytes would render as "0 KB" — require real streamed data.
    await expect(page.locator('.loopback-uploaded')).not.toContainText('0 KB', { timeout: 15_000 });

    await page.getByRole('button', { name: /停止并转写|Stop and transcribe/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 20_000 });

    // The completed loopback file went through the normal pipeline.
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/系统内录|System loopback/);
    await expect(page.getByTestId('session-status')).toHaveText(/已完成|Completed/, { timeout: 30_000 });
  });

  test('explains when the shared surface carries no audio', async ({ page }) => {
    await page.goto('/home');
    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
        configurable: true,
        value: async () => {
          const canvas = document.createElement('canvas');
          canvas.getContext('2d');
          return canvas.captureStream(10); // video only
        },
      });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: /内录系统声音|Record system audio/ })).toBeVisible();
    await page.getByRole('button', { name: /开始内录|Start recording/ }).click();
    await expect(page.getByText(/未捕获到音频|No audio was shared/)).toBeVisible();
    // The start action is offered again after the failed attempt.
    await expect(page.getByRole('button', { name: /开始内录|Start recording/ })).toBeVisible();
  });

  test('shows the unsupported hint when getDisplayMedia is missing', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
        configurable: true,
        get: () => undefined,
      });
    });
    await page.goto('/home');
    await expect(page.getByText(/当前环境不支持内录|Loopback capture is unavailable/)).toBeVisible();
    await expect(page.getByRole('button', { name: /开始内录|Start recording/ })).toBeDisabled();
  });
});
