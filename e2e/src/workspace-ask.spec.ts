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
  scenario = '',
): Promise<void> {
  const response = await page.request.put('/api/settings/provider-configs', {
    headers: { 'x-csrf-token': await currentCsrf(page) },
    data: {
      scope: 'instance',
      capability,
      provider: 'openai',
      model,
      baseUrl: `${mockBase}${scenario ? `/${scenario}` : ''}/openai/v1`,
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
    await expect(page.getByTestId('ask-answer').getByTestId('ask-citation')).toHaveCount(2);
    // The text and the recording are cited separately: the audio chip seeks the
    // shared player, the text chip opens the transcript at that same moment.
    const audioChip = page
      .getByTestId('ask-audio')
      .filter({ hasText: /\d+:\d{2}/ })
      .first();
    await expect(audioChip).toBeVisible();
    const clock = ((await audioChip.innerText()).match(/\d+:\d{2}/) ?? ['0:00'])[0]!;
    const expectedSeconds = Number(clock.split(':')[0]) * 60 + Number(clock.split(':')[1]);
    await audioChip.click();
    await expect
      .poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(expectedSeconds);

    const textChip = page
      .getByTestId('ask-source')
      .filter({ hasText: /^\[\d+\]\s*\d+:\d{2}$/ })
      .first();
    await expect(textChip).toBeVisible();
    await textChip.click();
    await expect(page).toHaveURL(/tab=transcript&t=\d+/);
  });

  test('a note citation marks the paragraphs it came from', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    await signIn(page);
    await page.goto('/ask');
    await page.getByTestId('ask-input').fill('What did the team review?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });

    // A note source carries the excerpt it cited: the link opens the note tab
    // with that excerpt's blocks marked, so the answer can be checked in place.
    const noteChip = page.getByTestId('ask-source').filter({ hasText: /摘要|Note/ }).first();
    await expect(noteChip).toBeVisible();
    await noteChip.click();
    await expect(page).toHaveURL(/tab=note&hl=/);
    const hits = page.getByTestId('note-markdown').locator('.note-hit');
    await expect(hits.first()).toBeVisible();
    await expect(hits.first()).toContainText(/Overview|The team reviewed|Summary/i);
  });

  test('answers across the workspace in keyword and vector modes', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    test.skip(!sessionId, 'session ask test did not create a session');
    await signIn(page);
    await expect(page.getByRole('link', { name: /问答|Ask AI/ })).toBeVisible();

    await page.goto('/ask');
    await expect(page.getByTestId('ask-page')).toContainText(/关键词检索|Keyword/);
    // The empty state centres the composer in the panel: its middle sits near
    // the card's middle instead of hugging the bottom edge.
    const card = (await page.getByTestId('ask-chat').boundingBox())!;
    const input = (await page.getByTestId('ask-input').boundingBox())!;
    expect(Math.abs(input.y + input.height / 2 - (card.y + card.height / 2))).toBeLessThan(120);
    // Inside the field, one line sits centred (symmetric padding, no manual
    // resize) and a long question grows the box instead of scrolling in a stub.
    const composer = page.getByTestId('ask-input');
    const metrics = await composer.evaluate((el) => {
      const field = el as HTMLTextAreaElement;
      const cs = getComputedStyle(field);
      return { padTop: cs.paddingTop, padBottom: cs.paddingBottom, resize: cs.resize, height: field.offsetHeight };
    });
    expect(metrics.padTop).toBe(metrics.padBottom);
    expect(metrics.resize).toBe('none');
    // The send button sits at the field's vertical centre, not under it.
    const centreDelta = async () => {
      const field = (await composer.boundingBox())!;
      const send = (await page.getByTestId('ask-send').boundingBox())!;
      return Math.abs(send.y + send.height / 2 - (field.y + field.height / 2));
    };
    expect(await centreDelta()).toBeLessThan(3);
    await composer.fill('x'.repeat(400));
    expect(await composer.evaluate((el) => (el as HTMLTextAreaElement).offsetHeight)).toBeGreaterThan(
      metrics.height,
    );
    // Still centred once the field has grown to several lines.
    expect(await centreDelta()).toBeLessThan(3);
    await composer.fill('');
    await expect
      .poll(() => composer.evaluate((el) => (el as HTMLTextAreaElement).offsetHeight))
      .toBe(metrics.height);
    await page.getByTestId('ask-input').fill('What did we decide?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('ask-source').first()).toBeVisible();
    // A transcript source carries its time and deep-links to that moment, where
    // the session player lands on the segment.
    const workspaceTime = page
      .getByTestId('ask-source')
      .filter({ hasText: /^\[\d+\]\s*\d+:\d{2}$/ })
      .first();
    await expect(workspaceTime).toBeVisible();
    const clock = ((await workspaceTime.innerText()).match(/\d+:\d{2}/) ?? ['0:00'])[0]!;
    const expectedSeconds = Number(clock.split(':')[0]) * 60 + Number(clock.split(':')[1]);
    await workspaceTime.click();
    await expect(page).toHaveURL(/tab=transcript&t=\d+/);
    await expect
      .poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1), { timeout: 15_000 })
      .toBeGreaterThanOrEqual(expectedSeconds);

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

  test('gives every inline citation one look and leaves code spans alone', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    await signIn(page);
    // /askcode/ streams an answer with a live marker and a marker inside code.
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini', 'askcode');

    await page.goto('/ask');
    await page.getByTestId('ask-input').fill('电视墙是怎么做的？');
    await page.getByTestId('ask-send').click();
    const answer = page.getByTestId('ask-answer');
    await expect(answer).toContainText('项目白板', { timeout: 30_000 });

    // A transcript marker is a seek button and a note marker is a link, but
    // both carry the same citation class, so the prose reads uniformly.
    const citations = page.getByTestId('ask-citation');
    await expect(citations).toHaveCount(1);
    await expect(citations.first()).toHaveClass(/ask-citation/);
    const shape = await citations.first().evaluate((el) => el.tagName);
    expect(['A', 'BUTTON']).toContain(shape);

    // A backticked marker is a code sample: it stays literal and is not turned
    // into Markdown link syntax.
    await expect(answer.locator('code')).toHaveText('[8]');
    await expect(answer).not.toContainText('](#cite-');

    // The source list below keeps its own pill look.
    await expect(page.getByTestId('ask-source').first()).toBeVisible();

    // Restore the default summary base for the rest of the suite.
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini');
  });

  test('keeps the conversation and draft through a citation jump and exports it', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    test.skip(!sessionId, 'session ask test did not create a session');
    await signIn(page);
    // The citation test above switched the summary base; put it back.
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini');

    await page.goto(`/sessions?selected=${sessionId}&tab=ask`);
    await page.getByTestId('ask-input').fill('What did the team review?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.', {
      timeout: 30_000,
    });
    await page.getByTestId('ask-input').fill('再多问一句，但先不发出去');

    // The chat exports in the formats the transcript supports, minus subtitles.
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('ask-export').click();
    await expect(page.getByTestId('ask-export-srt')).toHaveCount(0);
    await page.getByTestId('ask-export-md').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.md$/);

    // A citation jump unmounts the chat. Coming back keeps both the
    // conversation and the question that was still being typed.
    const noteChip = page.getByTestId('ask-source').filter({ hasText: /摘要|Note/ }).first();
    await noteChip.click();
    await expect(page).toHaveURL(/tab=note/);
    await page.goto(`/sessions?selected=${sessionId}&tab=ask`);
    await expect(page.getByTestId('ask-chat')).toContainText('This is the mock answer.');
    await expect(page.getByTestId('ask-input')).toHaveValue('再多问一句，但先不发出去');
  });

  test('lists only the sources the answer actually cites', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');
    test.skip(!sessionId, 'session ask test did not create a session');
    await signIn(page);
    // /asksources/ answers citing one passage while retrieval hands it several.
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini', 'asksources');

    await page.goto(`/sessions?selected=${sessionId}&tab=ask`);
    await page.getByTestId('ask-input').fill('引用来源和正文对不上？');
    await page.getByTestId('ask-send').click();
    const answer = page.getByTestId('ask-answer');
    await expect(answer).toContainText('Only the first passage is cited', { timeout: 30_000 });

    // Retrieval returns a note chunk and transcript chunks; only the cited one
    // is listed, so the panel cannot claim more sources than the text uses.
    await expect(page.getByTestId('ask-citation')).toHaveCount(1);
    await expect(page.getByTestId('ask-source')).toHaveCount(1);
    await expect(page.getByTestId('ask-source').first()).toContainText('[1]');

    // The passages the answer did not quote stay one click away: a conclusion
    // can still be played back from the audio chip of the transcript passage.
    await page.getByTestId('ask-sources-expand').click();
    const extraAudio = page.getByTestId('ask-audio').first();
    await expect(extraAudio).toBeVisible();
    const extraClock = ((await extraAudio.innerText()).match(/\d+:\d{2}/) ?? ['0:00'])[0]!;
    const extraSeconds =
      Number(extraClock.split(':')[0]) * 60 + Number(extraClock.split(':')[1]);
    await extraAudio.click();
    await expect
      .poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(extraSeconds);
    await page.getByTestId('ask-sources-collapse').click();
    await expect(page.getByTestId('ask-source')).toHaveCount(1);

    // Restore the default summary base for the rest of the suite.
    await configureProvider(page, mockBase!, 'summary', 'gpt-4o-mini');
  });
});
