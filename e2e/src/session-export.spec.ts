import { expect, test } from '@playwright/test';
import { join } from 'node:path';

/**
 * Ticket 16: exports surface on the session detail page — note Markdown, Word,
 * transcript plain text, and server-rendered PDF and DOCX downloads — through the
 * real browser and the same-origin proxy. Assumes the initialized instance
 * from the upload suite order (idempotent setup makes it standalone-safe).
 */
test.describe('note and transcript exports', () => {
  test('downloads note Markdown, Word, transcript text, and rendered PDF', async ({
    page,
  }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    // Idempotent init + login.
    await page.goto('/');
    const statusResponse = await page.request.get('/api/instance/status');
    const { initialized } = (await statusResponse.json()) as { initialized: boolean };
    if (!initialized) {
      await page.goto('/init');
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
    const csrf = await page.evaluate(() =>
      decodeURIComponent(
        document.cookie
          .split('; ')
          .find((row) => row.startsWith('vn_csrf='))
          ?.split('=')[1] ?? '',
      ),
    );
    for (const config of [
      { capability: 'transcription', model: 'whisper-1' },
      { capability: 'summary', model: 'gpt-4o-mini' },
    ]) {
      await page.request.put('/api/settings/provider-configs', {
        headers: { 'x-csrf-token': csrf },
        data: {
          scope: 'instance',
          provider: 'openai',
          baseUrl: `${mockBase}/openai/v1`,
          credential: 'good-key',
          ...config,
        },
      });
    }

    // Upload through the UI to reach the detail page.
    await page.goto('/home');
    const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
    const { readFile } = await import('node:fs/promises');
    const wavBuffer = await readFile(wavPath);
    await page
      .getByLabel(/选择文件|Choose file/)
      .setInputFiles({ name: 'export-clip.wav', mimeType: 'audio/wav', buffer: wavBuffer });
    await page.getByRole('button', { name: /上传录音|Upload recording/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);

    // Both note and transcript arrive via the pipeline (tabs are exclusive).
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 30_000 });

    // The unified export form selects format, content, and optional timestamps.
    const exportOptions = page.getByTestId('export-options');
    await expect(exportOptions).toBeVisible();
    await exportOptions.locator('summary').click();
    const format = page.getByTestId('export-format');
    const content = page.getByTestId('export-content');
    const submit = page.getByTestId('export-submit');
    // The native selects are comboboxes now: open, then pick the option.
    const choose = async (testId: 'export-format' | 'export-content', value: string) => {
      await page.getByTestId(testId).click();
      await page.getByTestId(`${testId}-option-${value}`).click();
    };

    // Combined Markdown includes both the saved note and timestamped transcript.
    await choose('export-format', 'md');
    await choose('export-content', 'both');
    await expect(page.getByLabel(/Include timestamps|包含时间戳/)).toBeChecked();
    const [mdDownload] = await Promise.all([page.waitForEvent('download'), submit.click()]);
    expect(mdDownload.suggestedFilename()).toBe('Meeting Notes.md');
    const mdText = await readFile(await mdDownload.path(), 'utf8');
    expect(mdText).toContain('## Overview');
    expect(mdText).toContain('The team reviewed the transcript pipeline.');
    expect(mdText).toContain('## Transcript');
    expect(mdText).toContain('[0:');
    expect(mdText).toContain('Good morning everyone');

    // Plain-text transcript can omit timestamps.
    await choose('export-format', 'txt');
    await choose('export-content', 'transcript');
    await page.getByLabel(/Include timestamps|包含时间戳/).uncheck();
    const [txtDownload] = await Promise.all([page.waitForEvent('download'), submit.click()]);
    // Transcript exports are named after the session, which the summary renamed
    // from the uploaded filename to its own title.
    expect(txtDownload.suggestedFilename()).toBe('Meeting Notes.txt');
    const txtText = await readFile(await txtDownload.path(), 'utf8');
    expect(txtText).toContain('Good morning everyone');
    expect(txtText).not.toMatch(/\[\d+:\d+\]/);

    // PDF and Word remain valid downloadable documents.
    await choose('export-format', 'pdf');
    await choose('export-content', 'note');
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), submit.click()]);
    expect(pdfDownload.suggestedFilename()).toBe('Meeting Notes.pdf');
    const pdfBytes = await readFile(await pdfDownload.path());
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    await choose('export-format', 'docx');
    const [docxDownload] = await Promise.all([page.waitForEvent('download'), submit.click()]);
    expect(docxDownload.suggestedFilename()).toBe('Meeting Notes.docx');
    const docxBytes = await readFile(await docxDownload.path());
    expect(docxBytes.subarray(0, 2).toString('latin1')).toBe('PK');
  });
});
