import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Same bootstrap as the other specs: initialize on first run, then sign in. */
async function signIn(page: import('@playwright/test').Page): Promise<void> {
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

async function configureProvider(
  page: import('@playwright/test').Page,
  mockBase: string,
  capability: 'transcription' | 'summary' | 'embedding',
  model: string,
): Promise<void> {
  const response = await page.request.put('/api/settings/provider-configs', {
    headers: { 'x-csrf-token': await currentCsrf(page) },
    data: {
      scope: 'instance',
      capability,
      provider: 'openai',
      model,
      baseUrl: `${mockBase}/openai/v1`,
      credential: 'good-key',
    },
  });
  expect(response.ok()).toBe(true);
}

/** Uploads through the API (resumable protocol), then waits for the note. */
async function createCompletedSession(page: import('@playwright/test').Page): Promise<string> {
  const buffer = await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  const csrf = await currentCsrf(page);
  const created = await page.request.post('/api/uploads/sessions', {
    headers: { 'x-csrf-token': csrf },
    data: {
      filename: 'ask-meeting.wav',
      sizeBytes: buffer.length,
      options: { autoNote: true },
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  // The e2e environment caps upload parts at 16 KiB, so stream it in chunks.
  const chunkBytes = 16 * 1024;
  for (let offset = 0; offset < buffer.length; offset += chunkBytes) {
    const part = await page.request.put(`/api/uploads/sessions/${id}/parts?offset=${offset}`, {
      headers: { 'content-type': 'application/octet-stream', 'x-csrf-token': csrf },
      data: buffer.subarray(offset, offset + chunkBytes),
    });
    expect(part.status()).toBe(200);
  }
  const complete = await page.request.post(`/api/uploads/sessions/${id}/complete`, {
    headers: { 'x-csrf-token': csrf },
    data: {},
  });
  expect(complete.status()).toBe(201);
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };

  const deadline = Date.now() + 40_000;
  for (;;) {
    const detail = await page.request.get(`/api/sessions/${voiceSessionId}`);
    const body = (await detail.json()) as { session: { status: string }; note: unknown };
    if (body.session.status === 'completed' && body.note !== null) return voiceSessionId;
    if (Date.now() > deadline) throw new Error('processing stalled');
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

test.describe.serial('Ask AI', () => {
  let sessionId = '';

  test('asks about one session and shows cited sources', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    await signIn(page);
    await configureProvider(page, mockBase!, 'transcription', 'whisper-1');
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini');
    await configureProvider(page, mockBase!, 'embedding', 'text-embedding-3-small');
    sessionId = await createCompletedSession(page);

    await page.goto(`/sessions?selected=${sessionId}&tab=ask`);
    await expect(page.getByTestId('ask-chat')).toBeVisible();
    await page.getByTestId('ask-input').fill('What did the team review?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('ask-source').first()).toBeVisible();
    // The answer renders as Markdown, and its `[1]` marker is a live citation
    // (a seek button here) rather than raw brackets in the text.
    await expect(page.getByTestId('ask-answer')).toBeVisible();
    await expect(page.getByTestId('ask-answer').getByTestId('ask-citation')).toHaveCount(1);
    // A transcript citation seeks the shared player instead of navigating.
    await expect(page).toHaveURL(new RegExp(`selected=${sessionId}`));
  });

  test('answers across the workspace in keyword and vector modes', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    test.skip(!sessionId, 'session ask test did not create a session');
    await signIn(page);
    await expect(page.getByRole('link', { name: /问答|Ask AI/ })).toBeVisible();

    await page.goto('/ask');
    await expect(page.getByTestId('ask-page')).toContainText(/关键词检索|Keyword/);
    await page.getByTestId('ask-input').fill('What did we decide?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('ask-source').first()).toBeVisible();

    // Switch to vector retrieval: settings save, then the page reflects it and
    // the first ask indexes the workspace before answering.
    const csrf = await currentCsrf(page);
    const saved = await page.request.put('/api/workspace/ask-settings', {
      headers: { 'x-csrf-token': csrf },
      data: { retrievalMode: 'vector' },
    });
    expect(saved.ok()).toBe(true);
    await page.goto('/ask');
    await expect(page.getByTestId('ask-page')).toContainText(/向量检索|Vector/);
    await page.getByTestId('ask-input').fill('Summarize the review.');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('ask-source').first()).toBeVisible();

    // Leave the workspace on the default so other specs are unaffected.
    await page.request.put('/api/workspace/ask-settings', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: { retrievalMode: 'keyword' },
    });
  });
});
