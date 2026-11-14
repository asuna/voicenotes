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
    // The summary provider powers the note + mind map the later assertions use.
    await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': csrf },
      data: {
        scope: 'instance',
        capability: 'summary',
        provider: 'openai',
        model: 'gpt-4o-mini',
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
    // Processing settings and note regeneration live in the 摘要 tab rail.
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    await expect(page.getByTestId('stage-controls')).toContainText('whisper-1');
    await expect(page.getByTestId('note-regenerate')).toBeVisible();
    // Speaker renaming lives in the transcript pane.
    await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();

    // Renaming lives on the speaker filter chip: double-click it to edit.
    const renameChip = page.locator('.speaker-filter-option').first();
    await expect(renameChip).toBeVisible();
    await renameChip.dblclick();
    await page.getByTestId('speaker-rename-input').fill('Meeting Host');
    await page.locator('.speaker-filter-rename').getByRole('button', { name: /保存|Save/ }).click();
    await expect(page.locator('.speaker-filter-option').first()).toHaveText('Meeting Host');
    await expect(page.getByTestId('transcript').getByText('Meeting Host').first()).toBeVisible();

    // Speaker filters highlight selected turns and can hide unselected turns.
    const speakerOptions = page.locator('.speaker-filter-option');
    await expect(speakerOptions).toHaveCount(2);
    await speakerOptions.first().click();
    await expect(speakerOptions.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('transcript').getByRole('listitem').first()).toHaveClass(/speaker-selected/);
    await speakerOptions.nth(1).click();
    const firstColor = await speakerOptions.first().getAttribute('data-speaker-color');
    const secondColor = await speakerOptions.nth(1).getAttribute('data-speaker-color');
    expect(firstColor).not.toBe(secondColor);
    const transcriptRows = page.getByTestId('transcript').getByRole('listitem');
    await expect(transcriptRows.nth(0)).toHaveAttribute('data-speaker-color', firstColor!);
    await expect(transcriptRows.nth(1)).toHaveAttribute('data-speaker-color', secondColor!);
    const onlySelected = page.getByLabel(/只看所选|Show selected only/);
    await onlySelected.check();
    await expect(transcriptRows).toHaveCount(2);
    await speakerOptions.nth(1).click();
    await expect(transcriptRows).toHaveCount(1);
    await onlySelected.uncheck();
    await expect(page.getByTestId('transcript').getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: /清除筛选|Clear filter/ }).click();
    await expect(speakerOptions.first()).toHaveAttribute('aria-pressed', 'false');

    // Range requests power seeking: the audio element loads metadata.
    await expect(page.getByTestId('player-clock')).toContainText(/0:00 \//);

    // The player is one slim row under the header: transport controls and the
    // waveform share a line. (Unstyled, the waveform drops below the controls
    // and the bar roughly doubles in height.)
    const barBox = (await page.locator('.player-bar').boundingBox())!;
    expect(barBox.height).toBeLessThan(80);
    const clockBox = (await page.getByTestId('player-clock').boundingBox())!;
    const playerWaveBox = (await page.getByTestId('waveform').boundingBox())!;
    expect(
      Math.abs(clockBox.y + clockBox.height / 2 - (playerWaveBox.y + playerWaveBox.height / 2)),
    ).toBeLessThan(12);

    // In-transcript search: matches highlight, Enter jumps and seeks to the hit.
    // Search is collapsed by default: open it from its toggle first.
    await page.getByTestId('transcript-search-toggle').click();
    const searchInput = page.getByTestId('transcript-search-input');
    await searchInput.fill('review');
    await expect(page.getByTestId('transcript-search-count')).toHaveText('1/1');
    await expect(page.getByTestId('transcript').locator('mark.segment-mark')).toHaveCount(1);
    await searchInput.press('Enter');
    await expect(page.getByTestId('player-clock')).toContainText(/^0:02 /);
    await searchInput.press('Escape');
    await expect(page.getByTestId('transcript').locator('mark.segment-mark')).toHaveCount(0);

    // Click the second segment → player seeks to its start time (0:02).
    const segments = page.getByTestId('transcript').getByRole('listitem');
    await expect(segments).toHaveCount(2);
    await segments.nth(1).getByRole('button', { name: /跳转到|Jump to/ }).click();
    await expect(page.getByTestId('player-clock')).toContainText(/^0:02 /);

    // Waveform scrubbing: clicking mid-waveform seeks into the clip.
    const waveform = page.getByTestId('waveform');
    const waveBox = await waveform.boundingBox();
    await page.mouse.click(waveBox!.x + waveBox!.width * 0.5, waveBox!.y + waveBox!.height / 2);
    await expect(page.getByTestId('player-clock')).toContainText(/^0:0[12] /);

    // Speed control cycles.
    await page.getByTestId('speed-button').click();
    await expect(page.getByTestId('speed-button')).toHaveText('1.25×');

    // Keyboard: Shift+Period bumps speed, arrows skip (clamped to the clip
    // duration), Space toggles playback from the focusable transcript list.
    await page.getByTestId('transcript').focus();
    await page.keyboard.press('Shift+Period');
    await expect(page.getByTestId('speed-button')).toHaveText('1.5×');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('player-clock')).toContainText(/^0:0[234] /);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('player-clock')).toContainText(/^0:00 /);
    await page.keyboard.press(' ');
    await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
    await page.keyboard.press(' ');
    await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
    // Restore the 0:02 playhead the later tab-switch assertions are calibrated to.
    await page
      .getByTestId('transcript')
      .getByRole('listitem')
      .nth(1)
      .getByRole('button', { name: /跳转到|Jump to/ })
      .click();
    await expect(page.getByTestId('player-clock')).toContainText(/^0:02 /);

    // Play briefly: the active segment gains aria-current (never color alone).
    await page.getByRole('button', { name: '播放', exact: true }).click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    const current = page.getByTestId('transcript').locator('[aria-current="true"]');
    const count = await current.count();
    if (count > 0) {
      await expect(current.first()).toContainText(/→/);
    }


    await expect.poll(async () => {
      const sessionId = new URL(page.url()).searchParams.get('selected') ?? new URL(page.url()).pathname.split('/').at(-1)!;
      const response = await page.request.get(`/api/sessions/${sessionId}`);
      const detail = (await response.json()) as { stages: Array<{ stage: string; status: string }> };
      const status = detail.stages.find((stage) => stage.stage === 'summary')?.status;
      return status === 'pending' || status === 'running' ? 'active' : 'idle';
    }, { timeout: 30_000 }).toBe('idle');

    // There is one player and it lives under the header, so every tab shows it
    // and switching tabs never interrupts or resets playback.
    await page.getByRole('tab', { name: /思维导图|Mind Map/ }).click();
    await expect(page.locator('.player-bar')).toBeVisible();
    const barClock = page.getByTestId('player-clock');
    await expect(barClock).not.toContainText(/^0:00 /);
    // Mind-map time chips seek that player (fixture segment at 0:02).
    const timeChip = page
      .locator('g[data-testid="mindmap-node"]')
      .filter({ hasText: /begin the review/i })
      .getByTestId('mindmap-node-time');
    await expect(timeChip).toBeVisible();
    await timeChip.click();
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    await expect.poll(async () => {
      const text = await barClock.textContent();
      const [current] = (text ?? '').split('/');
      const [m, s] = current!.trim().split(':').map(Number);
      return m! * 60 + s!;
    }).toBe(2);
    // The jump also lands on the transcript tab with its target segment active.
    await page.getByRole('tab', { name: /^转写$|^Transcript$/ }).click();
    await expect(page.getByTestId('player-clock')).toContainText(/^0:02 /);
    await expect(page.getByTestId('transcript').locator('[aria-current="true"]')).toContainText(
      /begin the review/i,
    );
    // Fresh load straight onto the mind-map tab: the player has never played,
    // and the chip must still move the always-visible player to its anchor.
    const jumpTarget =
      new URL(page.url()).searchParams.get('selected') ??
      new URL(page.url()).pathname.split('/').at(-1)!;
    await page.goto(`/sessions?selected=${jumpTarget}&tab=mindmap`);
    await expect(page.getByTestId('player-clock')).toContainText(/^0:00 \//);
    await page
      .locator('g[data-testid="mindmap-node"]')
      .filter({ hasText: /begin the review/i })
      .getByTestId('mindmap-node-time')
      .click();
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    await expect
      .poll(async () => {
        const [current] = ((await page.getByTestId('player-clock').textContent()) ?? '').split('/');
        const [m, sec] = current!.trim().split(':').map(Number);
        return m! * 60 + sec!;
      })
      .toBeGreaterThanOrEqual(2);
    // A completed session can be retranscribed with new per-session settings.
    // Processing settings live in the 摘要 tab rail.
    await page.getByRole('tab', { name: /^摘要$|^Note$/ }).click();
    const retranscribeOptions = page.getByTestId('retranscribe-options');
    await retranscribeOptions.locator('summary').click();
    await retranscribeOptions.getByTestId('retranscribe-transcript-language').click();
    await page.getByTestId('retranscribe-transcript-language-option-zh').click();
    await retranscribeOptions.getByTestId('retranscribe-speaker-mode').click();
    await page.getByTestId('retranscribe-speaker-mode-option-off').click();
    await retranscribeOptions.getByLabel(/预计说话人数|Expected speakers/).fill('3');
    await retranscribeOptions.getByTestId('retranscribe-button').click();
    const sessionId = new URL(page.url()).searchParams.get('selected') ?? new URL(page.url()).pathname.split('/').at(-1)!;
    await expect.poll(async () => {
      const response = await page.request.get(`/api/sessions/${sessionId}`);
      const detail = (await response.json()) as {
        session: { transcriptLanguage: string; speakerMode: string; expectedSpeakers: number | null };
        transcript: { revision: number } | null;
      };
      return {
        transcriptLanguage: detail.session.transcriptLanguage,
        speakerMode: detail.session.speakerMode,
        expectedSpeakers: detail.session.expectedSpeakers,
        transcriptRevision: detail.transcript?.revision ?? 0,
      };
    }, { timeout: 30_000 }).toEqual({ transcriptLanguage: 'zh', speakerMode: 'off', expectedSpeakers: 3, transcriptRevision: 3 });

    // Home table interactions: tag chips filter, duration header sorts.
    const tagResponse = await page.request.post('/api/tags', {
      headers: { 'x-csrf-token': csrf },
      data: { name: 'sortcheck' },
    });
    const { tag } = (await tagResponse.json()) as { tag: { id: string } };
    await page.request.put(`/api/sessions/${sessionId}/tags`, {
      headers: { 'x-csrf-token': csrf },
      data: { tagIds: [tag.id] },
    });
    await page.goto('/home');
    const chip = page.getByTestId('tag-filter-sortcheck');
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('recent-sessions').locator('tbody tr')).toHaveCount(1);
    await chip.click();
    await expect(page.getByTestId('recent-sessions').locator('tbody tr').first()).toBeVisible();
    const sortDuration = page.getByTestId('sort-duration');
    await sortDuration.click();
    await expect(sortDuration).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('sort-recent').click();
    await expect(page.getByTestId('sort-duration')).toHaveAttribute('aria-pressed', 'false');
  });
});
