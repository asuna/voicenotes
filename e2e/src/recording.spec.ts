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
 * desktop permissions needed).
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

// Headless Chromium needs both flags: the fake device provides getUserMedia
// microphone audio, and a running AudioContext for the fake loopback source.
test.use({
  launchOptions: {
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
    ],
  },
  permissions: ['microphone'],
});

test.describe('recorder card (录音)', () => {
  test('records the microphone, streams chunks live, and completes into a voice session', async ({
    page,
  }, testInfo) => {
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

    // Re-render so the recorder card sees the just-configured provider.
    await page.reload();
    await expect(page.getByRole('heading', { name: /^浏览器录音$|Browser recording/ })).toBeVisible();
    await page.getByTestId('home-recorder-toggle').click();
    await expect(page.getByTestId('home-recorder-panel')).toBeVisible();
    // Clicking elsewhere collapses the recorder; only interactions inside the
    // card (or its portaled popovers) keep it open.
    await page.getByTestId('home-kpis').click();
    await expect(page.getByTestId('home-recorder-panel')).toBeHidden();
    await page.getByTestId('home-recorder-toggle').click();
    // Transcription and note language are set separately; the note follows the
    // transcript unless a language is picked.
    await page.getByTestId('recorder-options-button').click();
    await expect(page.getByTestId('recorder-options-popover')).toBeVisible();
    await expect(page.getByTestId('recorder-noteLanguage')).toContainText(/跟随转录|Follow the transcript/);
    await page.getByTestId('recorder-noteLanguage').click();
    await page.getByTestId('recorder-noteLanguage-option-en').click();
    // The summary line reflects the choice without reopening the popover.
    await expect(page.getByTestId('recorder-options-summary')).toContainText(/EN/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /录麦克风|Record microphone/ }).click();

    // Recording state appears with a running timer.
    await expect(page.locator('.recorder-live')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.recorder-timer')).toContainText(/\d{2}:\d{2}/);
    await expect(page.locator('.recorder-source')).toHaveText(/正在录麦克风|Recording microphone/);

    // Chunks are streamed while recording (timeslice 5s) — not only at stop.
    // Zero bytes would render as "0 KB" — require real streamed data.
    await expect(page.locator('.recorder-uploaded')).not.toContainText('0 KB', { timeout: 15_000 });

    await page.getByRole('button', { name: /停止并转写|Stop and transcribe/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 20_000 });

    // The completed mic file went through the normal pipeline.
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/语音录音|Voice recording/);
    await expect(page.getByTestId('session-status')).toHaveText(/已完成|Completed/, { timeout: 30_000 });

    // The chosen note language reached the session, apart from the transcript one.
    const sessionId = new URL(page.url()).pathname.split('/').pop()!;
    const detail = (await (await page.request.get(`/api/sessions/${sessionId}`)).json()) as {
      session: { noteLanguage: string | null; transcriptLanguage: string };
    };
    expect(detail.session.noteLanguage).toBe('en');
    expect(detail.session.transcriptLanguage).toBe('auto');
  });

  test('records system audio via the loopback path and completes into a voice session', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    await fakeLoopbackAudio(page);
    await page.goto('/home');
    await expect(page.getByRole('heading', { name: /^浏览器录音$|Browser recording/ })).toBeVisible();

    await page.getByTestId('home-recorder-toggle').click();
    await page.getByRole('button', { name: /录系统声音|Record system audio/ }).click();

    await expect(page.locator('.recorder-live')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.recorder-source')).toHaveText(/正在内录系统声音|Recording system audio/);
    await expect(page.locator('.recorder-uploaded')).not.toContainText('0 KB', { timeout: 15_000 });

    await page.getByRole('button', { name: /停止并转写|Stop and transcribe/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 20_000 });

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
    await expect(page.getByRole('heading', { name: /^浏览器录音$|Browser recording/ })).toBeVisible();
    await page.getByTestId('home-recorder-toggle').click();
    await page.getByRole('button', { name: /录系统声音|Record system audio/ }).click();
    await expect(page.getByText(/未捕获到音频|No audio was shared/)).toBeVisible();
    // The start actions are offered again after the failed attempt.
    await expect(page.getByRole('button', { name: /录麦克风|Record microphone/ })).toBeVisible();
  });

  test('explains when the microphone permission is denied', async ({ page }) => {
    // Deterministic denial: the headless shell's getUserMedia rejection path
    // varies by audio backend, so fake the API the way the browser rejects it.
    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => {
          throw new DOMException('Permission denied', 'NotAllowedError');
        },
      });
    });
    await page.goto('/home');
    await page.getByTestId('home-recorder-toggle').click();
    // Transcription and note language are set separately; the note follows the
    // transcript unless a language is picked.
    await page.getByTestId('recorder-options-button').click();
    await expect(page.getByTestId('recorder-options-popover')).toBeVisible();
    await expect(page.getByTestId('recorder-noteLanguage')).toContainText(/跟随转录|Follow the transcript/);
    await page.getByTestId('recorder-noteLanguage').click();
    await page.getByTestId('recorder-noteLanguage-option-en').click();
    // The summary line reflects the choice without reopening the popover.
    await expect(page.getByTestId('recorder-options-summary')).toContainText(/EN/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /录麦克风|Record microphone/ }).click();
    await expect(page.getByText(/麦克风权限被拒绝|Microphone access was denied/)).toBeVisible();
    // System recording is unaffected by the mic denial.
    await expect(page.getByRole('button', { name: /录系统声音|Record system audio/ })).toBeEnabled();
  });

  test('shows the unsupported hint when capture APIs are missing', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        get: () => undefined,
      });
    });
    await page.goto('/home');
    await page.getByTestId('home-recorder-toggle').click();
    await expect(page.getByText(/当前环境不支持网页录音|In-browser recording is unavailable/)).toBeVisible();
    await expect(page.getByRole('button', { name: /录麦克风|Record microphone/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /录系统声音|Record system audio/ })).toBeDisabled();
  });
});
