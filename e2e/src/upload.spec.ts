import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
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
 * Ticket 03: upload a real recording through the browser, see the voice
 * session appear, and open its detail page.
 */
test.describe('upload and first recording', () => {
  test('uploads a recording and shows the new voice session', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    await ensureInitialized(page);
    // ensureInitialized signs us in when it initializes; otherwise log in.
    if (!page.url().includes('/home')) {
      await page.goto('/login');
      await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
      await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
      await page.getByRole('button', { name: /登录|Sign in/ }).click();
    }
    await expect(page).toHaveURL(/\/home$/);

    // Configure the transcription provider via the API (covered in UI elsewhere).
    const saveResponse = await page.request.put('/api/settings/provider-configs', {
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
    console.log('TX SAVE:', await saveResponse.text());
    expect(await saveResponse.text()).toContain('"hasCredential":true');
    // Summary provider for auto-note.
    const summarySave = await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: {
        scope: 'instance',
        capability: 'summary',
        provider: 'openai',
        model: 'gpt-4o-mini',
        baseUrl: `${mockBase}/openai/v1`,
        credential: 'good-key',
      },
    });
    expect(await summarySave.text()).toContain('"hasCredential":true');

    // The home page now advertises the provider and offers the upload action.
    await page.goto('/home');
    await expect(page.getByText(/将使用|Will use/)).toContainText(/openai/);
    // Hovering the dropzone signals that the row is the upload target.
    const dropzone = page.getByTestId('upload-dropzone');
    const idleBackground = await dropzone.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    await dropzone.hover();
    await page.waitForTimeout(250);
    const hoverBackground = await dropzone.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(hoverBackground).not.toBe(idleBackground);

    const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
    await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
    await expect(page.getByTestId('file-meta')).toContainText('meeting-recording.wav');

    // Processing options live in a popover now: transcription and note language
    // are separate choices there, and its button starts the upload.
    await page.getByTestId('upload-options-button').click();
    const options = page.getByTestId('upload-options-popover');
    await expect(options).toBeVisible();
    await expect(page.getByTestId('upload-card-transcriptLanguage')).toContainText(/自动检测|Auto-detect/);
    await expect(page.getByTestId('upload-card-noteLanguage')).toContainText(/跟随转录|Follow the transcript/);
    await page.getByTestId('upload-card-noteLanguage').click();
    await page.getByTestId('upload-card-noteLanguage-option-en').click();
    await page.getByTestId('upload-start').click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    const sessionUrl = page.url();
    // The title starts as the filename; the summary later renames it.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/meeting-recording|Meeting Notes/);
    // Recording metadata (filename, durations) lives in the 摘要 tab rail.
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByText('meeting-recording.wav')).toBeVisible();
    // The transcription pipeline completes; the transcript tab shows the segments.
    await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });
    const transcriptMeta = page.getByTestId('transcript-meta');
    await expect(transcriptMeta).toContainText('openai / whisper-1');
    await expect(transcriptMeta).toHaveAttribute('title', /(检测语言|Detected language): en/);
    await expect(page.getByTestId('transcript')).toContainText(/Good morning everyone/);
    await expect(page.getByTestId('session-status')).toHaveText(/已完成|Completed/);
    // The summary call also renamed the session after its suggested title.
    await expect(page.getByTestId('session-title')).toHaveText('Meeting Notes');

    // The chosen note language was stored separately from the transcript one.
    const sessionId = new URL(sessionUrl).pathname.split('/').pop()!;
    const stored = (await (await page.request.get(`/api/sessions/${sessionId}`)).json()) as {
      session: { noteLanguage: string | null; transcriptLanguage: string };
    };
    expect(stored.session.noteLanguage).toBe('en');
    expect(stored.session.transcriptLanguage).toBe('auto');

    // Mind map tab: the mock summary ships an outline; the tree renders.
    await page.getByRole('tab', { name: /思维导图|Mind Map/ }).click();
    await expect(page.getByTestId('mindmap-svg')).toBeVisible();
    await expect(page.getByTestId('mindmap-node').filter({ hasText: 'Meeting topic' })).toBeVisible();

    // Labels never escape their node rects (both axes); short labels get
    // dynamically wider boxes, the long fixture label wraps to multiple
    // lines — so the render must show width variety and a multiline node.
    const check = await page.evaluate(() => {
      let escaping = 0;
      let multiline = 0;
      const widths = new Set<number>();
      document.querySelectorAll('[data-testid="mindmap-node"]').forEach((g) => {
        const text = g.querySelector('text');
        const rect = g.querySelector('rect');
        if (!text || !rect) return;
        const rx = parseFloat(rect.getAttribute('x') ?? '0');
        const ry = parseFloat(rect.getAttribute('y') ?? '0');
        const rw = parseFloat(rect.getAttribute('width') ?? '0');
        const rh = parseFloat(rect.getAttribute('height') ?? '0');
        const tb = text.getBBox();
        if (tb.x < rx - 1 || tb.x + tb.width > rx + rw + 1 || tb.y < ry - 1 || tb.y + tb.height > ry + rh + 1) {
          escaping += 1;
        }
        widths.add(rw);
        if (text.querySelectorAll('tspan').length >= 2) multiline += 1;
      });
      return { escaping, multiline, widthVariety: widths.size };
    });
    expect(check.escaping).toBe(0);
    expect(check.multiline).toBeGreaterThan(0);
    expect(check.widthVariety).toBeGreaterThan(1);
    await page.getByTestId('mindmap-collapse').click();
    await expect(page.getByTestId('mindmap-svg').locator('g[data-testid="mindmap-node"]')).toHaveCount(1);
    await page.getByTestId('mindmap-expand').click();
    await expect(page.getByTestId('mindmap-svg').locator('g[data-testid="mindmap-node"]').first()).toBeVisible();

    // Time chips: fixture labels that appear in the transcript carry a real
    // timestamp; clicking one jumps to the transcript tab and seeks there.
    // Every non-root node is anchored now (exact/fuzzy/inherit); the fixture
    // outline has one root + four linked descendants.
    await expect(page.getByTestId('mindmap-node-time')).toHaveCount(4);
    const timeChip = page
      .locator('g[data-testid="mindmap-node"]')
      .filter({ hasText: /begin the review/i })
      .getByTestId('mindmap-node-time');
    await expect(timeChip).toBeVisible();
    await timeChip.click();
    await expect(page).toHaveURL(/tab=transcript/);
    const activeSegment = page.locator('[aria-current="true"]').first();
    await expect(activeSegment).toContainText(/begin the review/i, { timeout: 15_000 });
    // Back to the mind map (fresh mount: tree expanded, view reset) for the
    // zoom/collapse checks below.
    await page.getByRole('tab', { name: /思维导图|Mind Map/ }).click();
    await expect(page.getByTestId('mindmap-svg')).toBeVisible();
    await expect(page.getByTestId('mindmap-zoom-label')).toHaveText('100%');
    // Zoom toolbar updates the percentage readout and the viewport transform.
    await page.getByTestId('mindmap-zoom-in').click();
    await expect(page.getByTestId('mindmap-zoom-label')).toHaveText('120%');
    const viewport = page.getByTestId('mindmap-viewport');
    const beforeZoom = await viewport.evaluate((el) => getComputedStyle(el).transform);
    await page.getByTestId('mindmap-zoom-in').click();
    const afterZoom = await viewport.evaluate((el) => getComputedStyle(el).transform);
    expect(afterZoom).not.toBe(beforeZoom);

    // Drag pans the canvas (transform translate changes).
    const beforeDrag = await viewport.evaluate((el) => getComputedStyle(el).transform);
    const canvas = page.getByTestId('mindmap-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 60, { steps: 5 });
    await page.mouse.up();
    const afterDrag = await viewport.evaluate((el) => getComputedStyle(el).transform);
    expect(afterDrag).not.toBe(beforeDrag);

    // Wheel zooms around the cursor; reset restores 100%.
    await canvas.hover();
    await page.mouse.wheel(0, -240);
    await expect(page.getByTestId('mindmap-zoom-label')).not.toHaveText('120%');
    await page.getByTestId('mindmap-zoom-reset').click();
    await expect(page.getByTestId('mindmap-zoom-label')).toHaveText('100%');
    await expect(viewport.evaluate((el) => getComputedStyle(el).transform)).resolves.toContain('matrix(1, 0, 0, 1, 12, 12)');

    // PNG export: a real download with a mindmap-*.png name is produced.
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('mindmap-export-png').click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/^mindmap-.*\.png$/);

    // Mermaid export: the same outline as a mermaid mindmap diagram. Labels are
    // quoted with explicit ids so punctuation in a label cannot break the syntax,
    // and every non-root node carries its time anchor.
    const [mmdDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('mindmap-export-mermaid').click(),
    ]);
    expect(mmdDownload.suggestedFilename()).toMatch(/^mindmap-.*\.mmd$/);
    const mmd = await readFile((await mmdDownload.path())!, 'utf8');
    expect(mmd.startsWith('mindmap\n')).toBe(true);
    expect(mmd).toMatch(/^n0\["Meeting topic"\]$/m);
    expect(mmd).toMatch(/^ {2}n\d+\["[^"]+ \(\d+:\d{2}\)"\]$/m);
    expect(mmd).toMatch(/^ {4}n\d+\["/m);
    expect(mmd).toContain('Overview');
    expect(mmd).toContain("Let's begin the review");

    // Times are optional: the toolbar toggle hides the chips and drops the
    // anchors from every export, then restores them.
    await page.getByTestId('mindmap-times').click();
    await expect(page.getByTestId('mindmap-times')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('mindmap-node-time')).toHaveCount(0);
    const [untimedDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('mindmap-export-mermaid').click(),
    ]);
    const untimed = await readFile((await untimedDownload.path())!, 'utf8');
    expect(untimed).not.toMatch(/\(\d+:\d{2}\)/);
    expect(untimed).toContain('Overview');
    await page.getByTestId('mindmap-times').click();
    await expect(page.getByTestId('mindmap-node-time')).toHaveCount(4);

    // Collapsing must keep the toggled node inside the viewport: zoom in,
    // pan so the canvas origin leaves the view while the root stays visible,
    // then collapse the root — it must not jump back to the origin.
    for (let i = 0; i < 5; i++) await page.getByTestId('mindmap-zoom-in').click();
    await expect(page.getByTestId('mindmap-zoom-label')).toHaveText('249%');
    const box2 = (await canvas.boundingBox())!;
    const rootScreenY = await page.evaluate(() => {
      const g = [...document.querySelectorAll('[data-testid="mindmap-node"]')].find((el) =>
        el.textContent?.includes('Meeting topic'),
      );
      return (g as SVGGElement).getBoundingClientRect().top;
    });
    // Center the root vertically in the canvas.
    const targetY = box2.y + box2.height / 2;
    const dy = targetY - rootScreenY;
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2 + dy, { steps: 6 });
    await page.mouse.up();
    const rootBox = await page.evaluate(() => {
      const g = [...document.querySelectorAll('[data-testid="mindmap-node"]')].find((el) =>
        el.textContent?.includes('Meeting topic'),
      );
      const r = (g as SVGGElement).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(rootBox.x, rootBox.y);
    const anchored = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="mindmap-canvas"]')!.getBoundingClientRect();
      const g = [...document.querySelectorAll('[data-testid="mindmap-node"]')].find((el) =>
        el.textContent?.includes('Meeting topic'),
      );
      const r = (g as SVGGElement).getBoundingClientRect();
      return r.top >= canvas.top - 1 && r.bottom <= canvas.bottom + 1;
    });
    expect(anchored, 'collapsed root must stay inside the viewport').toBe(true);

    // Manual regeneration: synchronous endpoint, tree re-renders after refresh.
    await page.getByTestId('mindmap-regenerate').click();
    await expect(page.getByTestId('mindmap-regenerate')).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByTestId('mindmap-svg')).toBeVisible();

    // Auto-note produced a note with provenance; editing saves explicitly.
    await page.goto(sessionUrl);
    // Tabs replace the former stacked disclosures: note pane lives on 摘要.
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('note-markdown')).toContainText('Overview');
    await expect(page.getByTestId('transcription-duration')).toBeVisible();
    await expect(page.getByTestId('note-duration')).toBeVisible();
    await expect(page.getByTestId('note-title-input')).toHaveCount(0);
    // The transcript tab keeps its own scroll container.
    await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
    await expect(page.getByTestId('transcript')).toHaveCSS('overflow-y', 'auto');
    // Panes are exclusive now: switching tabs hides the other content.
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note-markdown')).toBeVisible();
    await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
    await expect(page.getByTestId('note-markdown')).toBeHidden();
    await page.getByTestId('session-title-edit').click();
    await expect(page.getByTestId('session-title-input')).toHaveValue('Meeting Notes');
    await page.getByTestId('session-title-input').fill('Weekly Team Sync');
    await page.getByTestId('session-title-save').click();
    await expect(page.getByTestId('session-title')).toHaveText('Weekly Team Sync');
    await page.reload();
    await expect(page.getByTestId('session-title')).toHaveText('Weekly Team Sync');
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note')).toBeVisible();
    await page.getByTestId('note-edit').click();
    await page.getByTestId('note-title-input').fill('Discarded draft');
    await page.getByTestId('note-cancel').click();
    await expect(page.getByTestId('note-title-input')).toHaveCount(0);
    await page.getByTestId('note-edit').click();
    await expect(page.getByTestId('note-title-input')).toHaveValue('Meeting Notes');
    await page.getByTestId('note-title-input').fill('Reviewed Meeting');
    await page.getByTestId('note-save').click();
    await expect(page.getByTestId('note-saved')).toBeVisible();
    await expect(page.getByTestId('note-edit')).toBeVisible();
    await expect(page.getByTestId('note')).toContainText('Reviewed Meeting');
    await page.reload();
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note')).toContainText('Reviewed Meeting');

    // The sessions list reflects the completed status.
    await page.goto('/sessions');
    await expect(page.getByRole('link', { name: 'Weekly Team Sync' }).first()).toBeVisible();
    await expect(page.getByText(/已完成|Completed/).first()).toBeVisible();

    // Unknown session IDs land on the not-found page.
    await page.goto('/sessions/00000000-0000-7000-8000-000000000000');
    await expect(page.locator('body')).toContainText(/404|not found/i);
  });

  test('network interruption keeps the upload resumable after reload', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    await ensureInitialized(page);
    await page.goto('/login');
    await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
    await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
    await page.getByRole('button', { name: /登录|Sign in/ }).click();
    await expect(page).toHaveURL(/\/home$/);

    const saveResponse = await page.request.put('/api/settings/provider-configs', {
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
    console.log('TX SAVE:', await saveResponse.text());
    expect(await saveResponse.text()).toContain('"hasCredential":true');

    // Abort every part PUT so the transfer cannot finish; the client records
    // the session in localStorage for the reload-resume path.
    const abortParts = { on: true };
    await page.route('**/api/uploads/sessions/*/parts**', async (route) => {
      if (abortParts.on) {
        await route.abort('connectionreset');
        return;
      }
      await route.continue();
    });

    await page.goto('/home');
    const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
    await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
    await page.getByRole('button', { name: /上传录音|Upload recording/ }).click();
    // The interrupted transfer surfaces the stable failure message.
    await expect(page.locator('.error-banner')).toContainText(/上传失败|Upload failed/, { timeout: 15_000 });

    // Reload: the unfinished upload is discovered and can be resumed.
    abortParts.on = false;
    await page.reload();
    await expect(page.getByText(/检测到未完成的上传|unfinished upload can be resumed/)).toBeVisible({
      timeout: 15_000,
    });
    await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
    await page.getByRole('button', { name: /继续上传|Resume upload/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/meeting-recording|Meeting Notes/);
  });
});

/**
 * Dropping a file onto the home upload zone opens the processing options in a
 * popover instead of the always-visible fields; picking a file with the dialog
 * keeps the plain button + options trigger.
 */
test('dropping a file opens the processing options popover', async ({ page }, testInfo) => {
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
  await page.reload();

  const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
  const buffer = await readFile(wavPath);
  await page.getByTestId('upload-dropzone').evaluate(
    (element, payload) => {
      const binary = atob(payload.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const file = new File([bytes], payload.name, { type: 'audio/wav' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      element.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: transfer }));
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
    },
    { base64: buffer.toString('base64'), name: 'dropped-recording.wav' },
  );

  const options = page.getByTestId('upload-options-popover');
  await expect(options).toBeVisible();
  await expect(page.getByTestId('file-meta')).toContainText('dropped-recording.wav');
  await expect(page.locator('#upload-card-transcriptLanguage')).toBeVisible();
  await expect(page.getByTestId('upload-start')).toBeVisible();

  // Dismissing keeps the chosen file; the chip row can reopen the options.
  await options.getByRole('button', { name: /取消|Cancel/ }).click();
  await expect(options).toBeHidden();
  await expect(page.getByTestId('file-meta')).toContainText('dropped-recording.wav');
  await page.getByTestId('upload-options-button').click();
  await expect(options).toBeVisible();
});

/**
 * Regression: the merged sidebar selects sessions through client-side links on
 * the same /sessions route, so the reading pane is re-rendered in place rather
 * than remounted. The header (title, status, tags) must follow the newly
 * selected session instead of keeping the first selection's state.
 */
test('switching sessions in the sidebar updates the reading pane header', async ({ page }, testInfo) => {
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

  // Two sessions with titles we control. The rename is explicit (PATCH) rather
  // than uploaded-file-derived: the mock summary pipeline renames untouched
  // sessions, which would otherwise race this assertion.
  const buffer = await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  for (const title of ['switch-alpha', 'switch-beta']) {
    const created = await page.request.post('/api/uploads', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      multipart: {
        file: { name: `${title}.wav`, mimeType: 'audio/wav', buffer },
      },
    });
    expect(created.status()).toBe(201);
    const { voiceSessionId } = (await created.json()) as { voiceSessionId: string };
    const renamed = await page.request.patch(`/api/sessions/${voiceSessionId}`, {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: { title },
    });
    expect(renamed.ok()).toBe(true);
  }

  await page.goto('/sessions');
  // The beta click is the regression: with a stale in-place re-render the
  // header still shows alpha's title there. Back to alpha proves it follows.
  for (const title of ['switch-alpha', 'switch-beta', 'switch-alpha']) {
    await page.getByRole('link', { name: title }).first().click();
    await expect(page.getByTestId('session-title')).toHaveText(title);
  }
});

/**
 * Mind map display modes: the map can take the whole content area (everything
 * right of the app sidebar) and can go native fullscreen. Phones only get
 * fullscreen, where the map owns the screen.
 */
test('the mind map expands over the content area and goes fullscreen', async ({ page }, testInfo) => {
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
  for (const capability of ['transcription', 'summary'] as const) {
    await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: {
        scope: 'instance',
        capability,
        provider: 'openai',
        model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
        baseUrl: `${mockBase}/openai/v1`,
        credential: 'good-key',
      },
    });
  }

  const buffer = await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  const created = await page.request.post('/api/uploads', {
    headers: { 'x-csrf-token': await currentCsrf(page) },
    multipart: { file: { name: 'mindmap-modes.wav', mimeType: 'audio/wav', buffer } },
  });
  expect(created.status()).toBe(201);
  const { voiceSessionId } = (await created.json()) as { voiceSessionId: string };

  // The map is generated by the summary stage; open the tab once it is done.
  await expect
    .poll(
      async () => {
        const detail = (await (await page.request.get(`/api/sessions/${voiceSessionId}`)).json()) as {
          session: { status: string };
          mindmap: unknown;
        };
        return detail.mindmap === null ? detail.session.status : 'ready';
      },
      { timeout: 45_000 },
    )
    .toBe('ready');

  await page.goto(`/sessions/${voiceSessionId}?tab=mindmap`);
  await expect(page.getByTestId('mindmap-svg')).toBeVisible({ timeout: 30_000 });

  // Expanded: the layer starts at the sidebar edge and fills the rest.
  await page.getByTestId('mindmap-widen').click();
  const layer = page.getByTestId('mindmap-fullbleed');
  await expect(layer).toBeVisible();
  const viewport = page.viewportSize()!;
  const layerBox = (await layer.boundingBox())!;
  const sidebarBox = (await page.getByTestId('sessions-sidebar').boundingBox())!;
  expect(layerBox.x).toBeGreaterThanOrEqual(sidebarBox.x + sidebarBox.width - 1);
  expect(layerBox.x + layerBox.width).toBeLessThanOrEqual(viewport.width + 1);
  // The sidebar stays usable next to the expanded map.
  await expect(page.getByTestId('sessions-sidebar').getByRole('link', { name: /语音会话|Voice sessions/ })).toBeVisible();
  await page.getByTestId('mindmap-widen').click();
  await expect(layer).toBeHidden();

  // Fullscreen goes through the Fullscreen API on the canvas itself.
  await page.getByTestId('mindmap-fullscreen').click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null))
    .toBe('mindmap-canvas');
  // Only the canvas is fullscreen, so it carries the exit control.
  await expect(page.getByTestId('mindmap-exit-fullscreen')).toBeVisible();
  await page.getByTestId('mindmap-exit-fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

  // Phones: only fullscreen; the full-page layer needs a sidebar to sit beside.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/sessions/${voiceSessionId}?tab=mindmap`);
  await expect(page.getByTestId('mindmap-svg')).toBeVisible();
  await expect(page.getByTestId('mindmap-widen')).toBeHidden();
  await expect(page.getByTestId('mindmap-fullscreen')).toBeVisible();
});
