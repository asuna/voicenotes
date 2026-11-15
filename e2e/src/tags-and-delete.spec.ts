import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Tag editing and deletion confirmations: the tag input only appears on demand
 * and every destructive action asks through a shadcn Popover instead of a
 * native confirm dialog.
 */
async function ensure(page: Page) {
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
  await page.waitForURL(/\/home$/);
}

async function csrf(page: Page): Promise<string> {
  return page.evaluate(() =>
    decodeURIComponent(
      document.cookie
        .split('; ')
        .find((row) => row.startsWith('vn_csrf='))
        ?.split('=')[1] ?? '',
    ),
  );
}

test('tags are added on demand and deletions ask through a popover', async ({ page }, testInfo) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');
  await ensure(page);
  for (const capability of ['transcription', 'summary'] as const) {
    await page.request.put('/api/settings/provider-configs', {
      headers: { 'x-csrf-token': await csrf(page) },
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
    headers: { 'x-csrf-token': await csrf(page) },
    multipart: { file: { name: 'tag-flow.wav', mimeType: 'audio/wav', buffer } },
  });
  expect(created.status()).toBe(201);
  const { voiceSessionId } = (await created.json()) as { voiceSessionId: string };
  await expect
    .poll(async () => {
      const detail = (await (await page.request.get(`/api/sessions/${voiceSessionId}`)).json()) as {
        session: { status: string };
      };
      return detail.session.status;
    })
    .toBe('completed');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/sessions/${voiceSessionId}?tab=transcript`);
  await expect(page.getByTestId('session-title')).toBeVisible();

  const tagRow = page.getByTestId('session-tags');
  // Idle: a trigger, no field.
  await expect(tagRow.getByTestId('tag-create-toggle')).toBeVisible();
  await expect(tagRow.getByTestId('tag-create-input')).toHaveCount(0);

  await tagRow.getByTestId('tag-create-toggle').click();
  await expect(tagRow.getByTestId('tag-create-input')).toBeVisible();
  await tagRow.getByTestId('tag-create-input').fill('Migration');
  await tagRow.getByTestId('tag-create-save').click();
  await expect(tagRow.locator('.tag-chip').filter({ hasText: 'Migration' })).toBeVisible();
  // Saving collapses the field again.
  await expect(tagRow.getByTestId('tag-create-input')).toHaveCount(0);

  const tags = (await (await page.request.get(`/api/sessions/${voiceSessionId}/tags`)).json()) as {
    tags: Array<{ id: string }>;
  };
  const tagId = tags.tags[0]!.id;

  // Deleting a tag asks first: cancel keeps it, confirm removes it everywhere.
  const chip = tagRow.locator('.tag-chip').filter({ hasText: 'Migration' });
  await chip.hover();
  await chip.getByTestId(`tag-delete-${tagId}`).click();
  const confirm = page.getByTestId(`tag-delete-${tagId}-confirm`);
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(/Migration/);
  await page.getByTestId(`tag-delete-${tagId}-cancel`).click();
  await expect(confirm).toBeHidden();
  await expect(chip).toBeVisible();

  await chip.getByTestId(`tag-delete-${tagId}`).click();
  await page.getByTestId(`tag-delete-${tagId}-confirm-action`).click();
  await expect(tagRow.locator('.tag-chip').filter({ hasText: 'Migration' })).toHaveCount(0);
  const remaining = (await (await page.request.get('/api/tags')).json()) as {
    tags: Array<{ id: string }>;
  };
  expect(remaining.tags.some((tag) => tag.id === tagId)).toBe(false);

  // Session deletion uses the same pattern and still lands in the recycle bin.
  await page.getByTestId('session-delete').click();
  const sessionConfirm = page.getByTestId('session-delete-confirm');
  await expect(sessionConfirm).toBeVisible();
  await expect(sessionConfirm).toContainText(/回收站|recycle bin/);
  await page.getByTestId('session-delete-cancel').click();
  await expect(sessionConfirm).toBeHidden();
  await expect(page.getByTestId('session-title')).toBeVisible();

  await page.getByTestId('session-delete').click();
  await page.getByTestId('session-delete-confirm-action').click();
  await expect(page).toHaveURL(/\/sessions(\?.*)?$/);
  const listing = (await (await page.request.get('/api/sessions')).json()) as {
    sessions: Array<{ id: string }>;
  };
  expect(listing.sessions.some((session) => session.id === voiceSessionId)).toBe(false);
});

test('the home row menu moves a session to another workspace', async ({ page }, testInfo) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;
  testInfo.skip(!mockBase, 'mock provider URL not provided');
  await ensure(page);
  await page.request.put('/api/settings/provider-configs', {
    headers: { 'x-csrf-token': await csrf(page) },
    data: {
      scope: 'instance',
      capability: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      baseUrl: `${mockBase}/openai/v1`,
      credential: 'good-key',
    },
  });

  const buffer = await readFile(join(import.meta.dirname, '../fixtures/meeting-recording.wav'));
  const created = await page.request.post('/api/uploads', {
    headers: { 'x-csrf-token': await csrf(page) },
    multipart: { file: { name: 'move-flow.wav', mimeType: 'audio/wav', buffer } },
  });
  expect(created.status()).toBe(201);
  const { voiceSessionId } = (await created.json()) as { voiceSessionId: string };
  await expect
    .poll(async () => {
      const detail = (await (await page.request.get(`/api/sessions/${voiceSessionId}`)).json()) as {
        session: { status: string };
      };
      return detail.session.status;
    })
    .toBe('completed');

  // A second workspace gives the move menu something to offer.
  const workspace = await page.request.post('/api/workspaces', {
    headers: { 'x-csrf-token': await csrf(page) },
    data: { name: 'Move Target' },
  });
  expect(workspace.status()).toBe(201);
  const target = (await workspace.json()) as { id: string };

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/home');
  const rowMenuButton = page.getByTestId(`session-row-menu-${voiceSessionId}`);
  await expect(rowMenuButton).toBeVisible();
  await rowMenuButton.click();
  const menu = page.getByTestId('session-row-menu');
  await expect(menu).toBeVisible();
  await page.getByTestId('menu-move').click();
  await menu.getByTestId(`menu-move-target-${target.id}`).click();

  // Toast confirms, the row leaves the home list, and the session now lives in
  // the other workspace.
  await expect(page.getByText(/已移动到|Moved to/)).toBeVisible();
  await expect(page.getByTestId(`session-row-menu-${voiceSessionId}`)).toHaveCount(0);
  const listing = (await (await page.request.get('/api/sessions')).json()) as {
    sessions: Array<{ id: string }>;
  };
  expect(listing.sessions.some((session) => session.id === voiceSessionId)).toBe(false);
  // From the (still personal) workspace context the session is gone.
  const gone = await page.request.get(`/api/sessions/${voiceSessionId}`);
  expect(gone.status()).toBe(404);
});
