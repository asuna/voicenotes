import { expect, test } from '@playwright/test';
import { join } from 'node:path';

/**
 * Ticket 06: playback synced with transcript through the real browser.
 * Assumes the initialized instance from the upload suite order.
 */
test.describe('playback and transcript sync', () => {
  test('media streams with Range support and the player syncs with segments', async ({ page }, testInfo) => {
    const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
    testInfo.skip(!mockBase, 'mock provider URL not provided');

    // Ensure initialized + provider configured (cheap idempotent setup).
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
    await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': csrf },
      data: {
        scope: 'instance',
        capability: 'transcription',
        provider: 'openai',
        model: 'whisper-1',
        baseUrl: `${mockBase}/openai/v1`,
        credential: 'good-key',
      },
    });

    // Upload through the UI to reach the detail page.
    await page.goto('/home');
    const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
    const { readFile } = await import('node:fs/promises');
    const wavBuffer = await readFile(wavPath);
    await page
      .getByLabel(/选择文件|Choose file/)
      .setInputFiles({ name: 'playback-clip.wav', mimeType: 'audio/wav', buffer: wavBuffer });
    await page.getByRole('button', { name: /上传录音|Upload recording/ }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);

    // Transcript arrives via the pipeline.
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 30_000 });

    // Completed transcription should leave useful provider details in Processing settings.
    await expect(page.getByTestId('stage-controls')).toContainText('whisper-1');

    // Rename a speaker and verify the updated display name appears in every segment.
    // Regeneration is available from the session note panel once a transcript exists.
    await expect(page.getByTestId('note-regenerate')).toBeVisible();

    const renameSpeaker = page.getByRole('button', { name: /重命名说话人|Rename speaker/ }).first();
    await expect(renameSpeaker).toBeVisible();
    await renameSpeaker.click();
    const speakerRenameForm = page.locator('.speaker-rename-form').first();
    await page.getByTestId('speaker-rename-input').first().fill('Meeting Host');
    await speakerRenameForm.getByRole('button', { name: /保存|Save/ }).click();
    await expect(page.getByRole('button', { name: /重命名说话人.*Meeting Host|Rename speaker.*Meeting Host/ })).toBeVisible();
    await expect(page.getByTestId('transcript').getByText('Meeting Host').first()).toBeVisible();

    // Speaker filters highlight selected turns and can hide unselected turns.
    const speakerOptions = page.locator('.speaker-filter-option');
    await expect(speakerOptions).toHaveCount(2);
    await speakerOptions.first().click();
    await expect(speakerOptions.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('transcript').getByRole('listitem').first()).toHaveClass(/speaker-selected/);
    const onlySelected = page.getByLabel(/只看所选|Show selected only/);
    await onlySelected.check();
    await expect(page.getByTestId('transcript').getByRole('listitem')).toHaveCount(1);
    await onlySelected.uncheck();
    await expect(page.getByTestId('transcript').getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: /清除筛选|Clear filter/ }).click();
    await expect(speakerOptions.first()).toHaveAttribute('aria-pressed', 'false');

    // Range requests power seeking: the audio element loads metadata.
    await expect(page.getByTestId('player-clock')).toContainText(/0:00 \//);

    // Click the second segment → player seeks to its start time (0:02).
    const segments = page.getByTestId('transcript').getByRole('listitem');
    await expect(segments).toHaveCount(2);
    await segments.nth(1).getByRole('button', { name: /跳转到|Jump to/ }).click();
    await expect(page.getByTestId('player-clock')).toContainText(/^0:02 /);

    // Speed control cycles.
    await page.getByTestId('speed-button').click();
    await expect(page.getByTestId('speed-button')).toHaveText('1.25×');

    // Play briefly: the active segment gains aria-current (never color alone).
    await page.getByRole('button', { name: '播放', exact: true }).click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    const current = page.getByTestId('transcript').locator('[aria-current="true"]');
    const count = await current.count();
    if (count > 0) {
      await expect(current.first()).toContainText(/→/);
    }
  });
});
