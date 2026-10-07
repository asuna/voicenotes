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

    // Both note and transcript arrive via the pipeline.
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('note')).toBeVisible({ timeout: 30_000 });

    // The export section exposes all four formats.
    const mdLink = page.getByTestId('export-note-md');
    const pdfLink = page.getByTestId('export-note-pdf');
    const docxLink = page.getByTestId('export-note-docx');
    const txtLink = page.getByTestId('export-transcript-txt');
    await expect(mdLink).toBeVisible();
    await expect(pdfLink).toBeVisible();
    await expect(docxLink).toBeVisible();
    await expect(txtLink).toBeVisible();

    // Markdown export downloads the CURRENT saved note projection.
    const [mdDownload] = await Promise.all([page.waitForEvent('download'), mdLink.click()]);
    expect(mdDownload.suggestedFilename()).toBe('Meeting Notes.md');
    const mdText = await readFile(await mdDownload.path(), 'utf8');
    expect(mdText).toContain('## Overview');
    expect(mdText).toContain('The team reviewed the transcript pipeline.');

    // Transcript export downloads the time-ordered plain text.
    const [txtDownload] = await Promise.all([page.waitForEvent('download'), txtLink.click()]);
    expect(txtDownload.suggestedFilename()).toBe('export-clip.txt');
    const txtText = await readFile(await txtDownload.path(), 'utf8');
    expect(txtText).toContain('Good morning everyone');
    expect(txtText).toMatch(/\[\d+:\d+\]/);

    // The PDF is a real rendered file: downloads with a .pdf name and %PDF magic.
    const [pdfDownload] = await Promise.all([page.waitForEvent('download'), pdfLink.click()]);
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/);
    const pdfBytes = await readFile(await pdfDownload.path());
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // DOCX is a native Office Open XML package.
    const [docxDownload] = await Promise.all([page.waitForEvent('download'), docxLink.click()]);
    expect(docxDownload.suggestedFilename()).toBe('Meeting Notes.docx');
    const docxBytes = await readFile(await docxDownload.path());
    expect(docxBytes.subarray(0, 2).toString('latin1')).toBe('PK');
  });
});
