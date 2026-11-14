import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

/**
 * Team workspaces end-to-end: create a Team Workspace from the sidebar
 * switcher, share it with a registered user, upload a Voice Session into the
 * team context, move it back to the Personal Workspace, and verify the member
 * sees the shared workspace without management powers.
 */

async function ensureInitialized(page: Page): Promise<void> {
  await page.goto('/init');
  if (!page.url().endsWith('/init')) return; // already initialized
  await page.getByLabel(/显示名|Display name/).fill('Owner');
  await page.getByLabel(/邮箱|Email/).fill('owner@example.com');
  await page.getByLabel(/^密码|Password$/).fill('correct-horse-battery');
  await page.getByRole('button', { name: /初始化实例|Initialize instance/ }).click();
  await page.waitForURL(/\/home$/, { timeout: 15_000 }).catch(() => undefined);
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/邮箱|Email/).fill(email);
  await page.getByLabel(/^密码|Password$/).fill(password);
  await page.getByRole('button', { name: /登录|Sign in/ }).click();
  await expect(page).toHaveURL(/\/home$/);
}

async function currentCsrf(page: Page): Promise<string> {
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

async function openWorkspaceMenu(page: Page): Promise<void> {
  await page.getByTestId('workspace-switcher-button').click();
  await expect(page.getByTestId('workspace-menu')).toBeVisible();
}

test('team workspaces: create, share with a member, and move a session', async ({ page, browser }) => {
  const mockBase = process.env.VN_E2E_MOCK_PROVIDERS_URL;

  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await login(page, 'owner@example.com', 'correct-horse-battery');
  }

  // Providers so uploads work regardless of run order (idempotent PUT).
  if (mockBase) {
    for (const capability of ['transcription', 'summary'] as const) {
      const response = await page.request.put('/api/settings/provider-configs', {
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
      expect(response.status()).toBe(200);
    }
  }

  // A second registered user to share with (409 when re-running the suite).
  const provisioned = await page.request.post('/api/ops/users', {
    headers: { 'x-csrf-token': await currentCsrf(page) },
    data: {
      email: 'team-mate@example.com',
      displayName: 'Team Mate',
      password: 'team-mate-password',
    },
  });
  expect([201, 409]).toContain(provisioned.status());

  // Create a Team Workspace from the sidebar switcher; creation activates it.
  await openWorkspaceMenu(page);
  await page.getByTestId('workspace-create-toggle').click();
  await page.getByTestId('workspace-create-name').fill('Product Team');
  await page.getByTestId('workspace-create-submit').click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Product Team');

  // The settings page exposes membership management for the active team.
  await page.goto('/settings?tab=workspace');
  const panel = page.getByTestId('workspace-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('workspace-name')).toHaveText('Product Team');
  await panel.getByTestId('workspace-add-member-email').fill('team-mate');
  const results = panel.getByTestId('workspace-search-results');
  await expect(results.getByRole('option', { name: /Team Mate/ })).toBeVisible();
  await results.getByRole('option', { name: /Team Mate/ }).click();
  await expect(panel.getByTestId('workspace-add-member-selected')).toContainText('team-mate@example.com');
  await panel.getByTestId('workspace-add-member-submit').click();
  await expect(panel.getByTestId('workspace-notice')).toHaveText(/已添加成员|Member added/);

  // The directory returns every user: the member just added is searchable
  // again, annotated as already a member.
  await panel.getByTestId('workspace-add-member-email').fill('team-mate');
  await expect(
    panel.getByTestId('workspace-search-results').getByRole('option', { name: /Team Mate/ }),
  ).toContainText('已是成员');
  await panel.getByTestId('workspace-add-member-email').fill('');

  // Upload a Voice Session into the team workspace (active context).
  await page.goto('/home');
  const wavPath = join(import.meta.dirname, '../fixtures/meeting-recording.wav');
  await page.getByLabel(/选择文件|Choose file/).setInputFiles(wavPath);
  await page.getByRole('button', { name: /上传录音|Upload recording/ }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  const sessionUrl = page.url();
  // The summary renames the session after its own title; either is expected here.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/meeting-recording|Meeting Notes/);

  // Extra workspaces so the move menu is tall: it used to open upward from the
  // header near the top of the screen and end up partly off-screen, where its
  // targets could not be clicked.
  for (const name of ['Move Team 1', 'Move Team 2', 'Move Team 3', 'Move Team 4', 'Move Team 5']) {
    const created = await page.request.post('/api/workspaces', {
      headers: { 'x-csrf-token': await currentCsrf(page) },
      data: { name },
    });
    expect(created.status()).toBeLessThan(300);
  }

  // Move it to the Personal Workspace from the session header.
  await page.getByTestId('session-move').click();
  const moveMenu = page.getByTestId('move-session-menu');
  await expect(moveMenu).toBeVisible();
  const menuBounds = await moveMenu.boundingBox();
  const viewport = page.viewportSize()!;
  expect(menuBounds).not.toBeNull();
  expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds!.y).toBeGreaterThanOrEqual(0);
  expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(menuBounds!.y + menuBounds!.height).toBeLessThanOrEqual(viewport.height + 0.5);
  await moveMenu.getByRole('menuitem').filter({ hasText: /^Owner/ }).click();
  await expect(page).toHaveURL(/\/sessions$/);

  // The session left the team list…
  await expect(page).not.toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  await page.waitForTimeout(300);
  // …and is listed in the Personal Workspace after switching back.
  await openWorkspaceMenu(page);
  await page
    .getByTestId('workspace-menu')
    .getByRole('menuitemradio', { name: /Owner/ })
    .click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Owner');
  const movedId = sessionUrl.split('/').pop()!;
  await page.goto('/sessions');
  await expect(page.locator(`[data-testid="session-item"][href*="${movedId}"]`)).toHaveCount(1);

  // The member sees the shared team workspace but no management controls,
  // and the moved session is not in the team workspace.
  const memberContext = await browser.newContext();
  try {
    const memberPage = await memberContext.newPage();
    await login(memberPage, 'team-mate@example.com', 'team-mate-password');
    await openWorkspaceMenu(memberPage);
    await memberPage
      .getByTestId('workspace-menu')
      .getByRole('menuitemradio', { name: /Product Team/ })
      .click();
    await expect(memberPage.getByTestId('workspace-switcher-button')).toContainText('Product Team');
    await memberPage.goto(`/sessions`);
    await expect(memberPage.getByTestId('app-sidebar')).toContainText('Product Team');
    await expect(memberPage.locator(`[data-testid="session-item"][href*="${movedId}"]`)).toHaveCount(0);

    await memberPage.goto('/settings?tab=workspace');
    const memberPanel = memberPage.getByTestId('workspace-panel');
    await expect(memberPanel.getByTestId('workspace-name')).toHaveText('Product Team');
    await expect(memberPanel.getByTestId('workspace-add-member-email')).toHaveCount(0);
    await expect(memberPanel.getByTestId('workspace-rename-toggle')).toHaveCount(0);
    await expect(memberPage.locator(`[data-testid="session-item"][href*="${movedId}"]`)).toHaveCount(0);
  } finally {
    await memberContext.close();
  }

  // Workspace hotwords persist for future transcriptions.
  await page.goto('/settings?tab=workspace');
  const hotwordPanel = page.getByTestId('hotwords-panel');
  await expect(hotwordPanel).toBeVisible();
  const hotwords = 'VoiceNotes\n间位麻醉';
  await hotwordPanel.getByTestId('hotwords-input').fill(hotwords);
  await hotwordPanel.getByTestId('hotwords-save').click();
  await expect(hotwordPanel.getByTestId('hotwords-notice')).toHaveText(/已保存|Saved/);
  await page.reload();
  await expect(page.getByTestId('hotwords-input')).toHaveValue(hotwords);

  // Admins/owners can remove members from the list (owner does it here).
  await openWorkspaceMenu(page);
  await page.getByTestId('workspace-menu').getByRole('menuitemradio', { name: /Product Team/ }).click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Product Team');
  await page.goto('/settings?tab=workspace');
  const ownerPanel = page.getByTestId('workspace-panel');
  const memberRow = ownerPanel.locator('li').filter({ hasText: 'team-mate@example.com' });
  await expect(memberRow).toBeVisible();
  page.on('dialog', (dialog) => void dialog.accept());
  await memberRow.getByRole('button', { name: /移除|Remove/ }).click();
  await expect(ownerPanel.getByTestId('workspace-notice')).toHaveText(/已移除成员|Member removed/);
  await expect(ownerPanel.getByTestId('workspace-members')).not.toContainText('team-mate@example.com');
});

test('mobile drawer: create and switch workspaces from the sidebar', async ({ page }) => {
  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await login(page, 'owner@example.com', 'correct-horse-battery');
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // The switcher lives at the top of the mobile drawer (it used to be
  // desktop-only), so open the drawer first.
  await page.getByTestId('sidebar-menu-button').click();
  await openWorkspaceMenu(page);

  // Creating a workspace from the drawer activates it and closes the drawer.
  await page.getByTestId('workspace-create-toggle').click();
  await page.getByTestId('workspace-create-name').fill('Mobile Team');
  await page.getByTestId('workspace-create-submit').click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Mobile Team');
  await expect(page.getByTestId('sidebar-backdrop')).toBeHidden();

  // Switching back to the Personal Workspace also closes the drawer.
  await page.getByTestId('sidebar-menu-button').click();
  await openWorkspaceMenu(page);
  await page
    .getByTestId('workspace-menu')
    .getByRole('menuitemradio', { name: /Owner/ })
    .click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Owner');
  await expect(page.getByTestId('sidebar-backdrop')).toBeHidden();
});

/**
 * Terms & hotwords are workspace-owned. The panel used to load them once on
 * mount, so switching workspaces kept showing — and saving — the previous
 * workspace's list.
 */
test('terms and hotwords stay per workspace across switches', async ({ page }) => {
  await ensureInitialized(page);
  if (!page.url().includes('/home')) {
    await login(page, 'owner@example.com', 'correct-horse-battery');
  }

  // The active workspace: the browser cookie while a team is selected, the
  // personal workspace (reported by /api/auth/me) before any switch.
  const workspaceId = async (): Promise<string> => {
    const cookie = await page.evaluate(
      () =>
        decodeURIComponent(
          document.cookie
            .split('; ')
            .find((row) => row.startsWith('vn_ws='))
            ?.split('=')[1] ?? '',
        ),
    );
    if (cookie) return cookie;
    const me = (await (await page.request.get('/api/auth/me')).json()) as {
      workspace: { id: string };
    };
    return me.workspace.id;
  };
  const hotwordsFor = async (id: string): Promise<string> => {
    const response = await page.request.get('/api/workspace/hotwords', {
      headers: { 'x-workspace-id': id },
    });
    return ((await response.json()) as { hotwords: string }).hotwords;
  };

  // Save a list in the Personal Workspace (another test in this file may have
  // written one already, so set it rather than assuming it is empty).
  await page.goto('/settings?tab=workspace');
  const personalId = await workspaceId();
  const personalTerms = 'VoiceNotes\n张伟';
  await page.getByTestId('hotwords-input').fill(personalTerms);
  await page.getByTestId('hotwords-save').click();
  await expect(page.getByTestId('hotwords-notice')).toContainText(/已保存|Saved/);
  await expect(page.getByTestId('hotwords-input')).toHaveValue(personalTerms);
  expect(await hotwordsFor(personalId)).toBe(personalTerms);

  // Switch workspace from this very page: the panel is client state on a
  // refreshing server page, so it must pick up the new workspace's list without
  // a full reload (it used to keep the previous workspace's terms and would
  // save them into the new one).
  await openWorkspaceMenu(page);
  await page.getByTestId('workspace-create-toggle').click();
  await page.getByTestId('workspace-create-name').fill('Hotword Team');
  await page.getByTestId('workspace-create-submit').click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Hotword Team');
  await expect(page.getByTestId('hotwords-input')).toHaveValue('');

  const teamId = await workspaceId();
  expect(teamId).not.toBe(personalId);
  await page.getByTestId('hotwords-input').fill('DeepSeek');
  await page.getByTestId('hotwords-save').click();
  await expect(page.getByTestId('hotwords-notice')).toContainText(/已保存|Saved/);
  expect(await hotwordsFor(teamId)).toBe('DeepSeek');
  expect(await hotwordsFor(personalId)).toBe(personalTerms);

  // Switching back restores the personal list instead of keeping the team's.
  await openWorkspaceMenu(page);
  await page
    .getByTestId('workspace-menu')
    .getByRole('menuitemradio', { name: /Owner/ })
    .click();
  await expect(page.getByTestId('workspace-switcher-button')).toContainText('Owner');
  await expect(page.getByTestId('hotwords-input')).toHaveValue(personalTerms);
});
