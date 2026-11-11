import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, eq } from 'drizzle-orm';
import {
  auditEvents,
  notes,
  processingStages,
  recordings,
  shares,
  tags,
  transcripts,
  voiceSessions,
  voiceSessionTags,
  workspaces,
} from '@voicenotes/db';
import { errorOf } from '@voicenotes/testing';
import { startApiHarness, type ApiHarness } from './harness.js';

const execFileAsync = promisify(execFile);

const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery', displayName: 'Admin' };
const PASSWORD = 'wolves-jump-high';
let harness: ApiHarness;

beforeAll(async () => {
  harness = await startApiHarness();
});

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetData();
  const admin = harness.newClient();
  await admin.primeCsrf();
  const init = await admin.post('/api/instance/init', ADMIN);
  if (init.status !== 201) throw new Error('instance init failed in setup');
});

async function adminClient() {
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', ADMIN);
  if (login.status !== 200) throw new Error('admin login failed in setup');
  return client;
}

/** Instance provider defaults so uploads can be created (mock providers answer the pipeline). */
async function configureProviders(): Promise<void> {
  const admin = await adminClient();
  for (const capability of ['transcription', 'summary'] as const) {
    const save = await admin.put('/api/settings/provider-configs', {
      scope: 'instance',
      capability,
      provider: 'openai',
      model: capability === 'transcription' ? 'whisper-1' : 'gpt-4o-mini',
      baseUrl: `${harness.mockProviders.baseUrl}/openai/v1`,
      credential: 'good-key',
    });
    if (save.status !== 200) throw new Error(`provider config failed for ${capability}`);
  }
}

/** Registers a user (as System Administrator) and returns a logged-in client. */
async function makeUser(email: string, displayName: string) {
  const admin = await adminClient();
  const created = await admin.post('/api/ops/users', { email, displayName, password: PASSWORD });
  if (created.status !== 201) throw new Error(`user provisioning failed for ${email}`);
  const body = (await created.json()) as {
    user: { id: string };
    workspace: { id: string; kind: string; role: string };
  };
  const client = harness.newClient();
  await client.primeCsrf();
  const login = await client.post('/api/auth/login', { email, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed for ${email}`);
  return { client, userId: body.user.id, personalWorkspaceId: body.workspace.id };
}

async function makeWav(): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'vn-fixture-'));
  const path = join(dir, 'fixture.wav');
  await execFileAsync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', path],
    { timeout: 60_000 },
  );
  const buffer = await readFile(path);
  await rm(dir, { recursive: true, force: true });
  return buffer;
}

/** Uploads one recording and completes it into a Voice Session (processing may still run). */
async function createSession(
  client: ReturnType<typeof harness.newClient>,
  workspaceId?: string,
): Promise<string> {
  await configureProviders();
  const contextHeaders = workspaceId ? { 'x-workspace-id': workspaceId } : {};
  const buffer = await makeWav();
  const created = await client.post(
    '/api/uploads/sessions',
    {
      filename: 'workspace-move.wav',
      sizeBytes: buffer.length,
      options: { autoNote: false },
    },
    contextHeaders,
  );
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const part = await fetch(`${harness.baseUrl}/api/uploads/sessions/${id}/parts?offset=0`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      cookie: `vn_session=${client.getCookie('vn_session')}; vn_csrf=${client.getCookie('vn_csrf')}`,
      'x-csrf-token': client.getCookie('vn_csrf')!,
      ...contextHeaders,
    },
    body: new Uint8Array(buffer),
  });
  expect(part.status).toBe(200);
  const complete = await client.post(`/api/uploads/sessions/${id}/complete`, {}, contextHeaders);
  expect(complete.status).toBe(201);
  const { voiceSessionId } = (await complete.json()) as { voiceSessionId: string };
  return voiceSessionId;
}

describe('workspace creation and listing', () => {
  it('creates a Team Workspace with the creator as owner; list puts personal first', async () => {
    const { client, personalWorkspaceId } = await makeUser('owner@example.com', 'Owner');

    const created = await client.post('/api/workspaces', { name: '  Product Team  ' });
    expect(created.status).toBe(201);
    const team = (await created.json()) as { id: string; kind: string; role: string; memberCount: number };
    expect(team).toMatchObject({ kind: 'team', role: 'owner', memberCount: 1 });

    const list = await client.get('/api/workspaces');
    expect(list.status).toBe(200);
    const { workspaces } = (await list.json()) as {
      workspaces: Array<{ id: string; kind: string; role: string; memberCount: number }>;
    };
    expect(workspaces.map((workspace) => workspace.id)).toEqual([personalWorkspaceId, team.id]);
    expect(workspaces[0]).toMatchObject({ kind: 'personal', role: 'owner' });
    expect(workspaces[1]).toMatchObject({ id: team.id, memberCount: 1 });

    // /api/auth/me reflects the active (default: personal) workspace and the full list.
    const me = await client.get('/api/auth/me');
    const meBody = (await me.json()) as {
      workspace: { id: string };
      workspaces: Array<{ id: string }>;
    };
    expect(meBody.workspace.id).toBe(personalWorkspaceId);
    expect(meBody.workspaces).toHaveLength(2);
  });

  it('rejects blank or over-long names', async () => {
    const { client } = await makeUser('namer@example.com', 'Namer');
    const blank = await client.post('/api/workspaces', { name: '   ' });
    expect(blank.status).toBe(400);
    expect((await errorOf(blank)).code).toBe('validation_error');
    const long = await client.post('/api/workspaces', { name: 'x'.repeat(81) });
    expect(long.status).toBe(400);
  });

  it('activates a workspace via the x-workspace-id header and refuses non-member workspaces', async () => {
    const owner = await makeUser('ws-owner@example.com', 'Ws Owner');
    const other = await makeUser('ws-other@example.com', 'Ws Other');
    const created = await owner.client.post('/api/workspaces', { name: 'Secret Team' });
    const team = (await created.json()) as { id: string };

    const activated = await owner.client.get('/api/auth/me', { 'x-workspace-id': team.id });
    expect(activated.status).toBe(200);
    expect(((await activated.json()) as { workspace: { id: string } }).workspace.id).toBe(team.id);

    const refused = await other.client.get('/api/auth/me', { 'x-workspace-id': team.id });
    expect(refused.status).toBe(403);
    expect((await errorOf(refused)).code).toBe('forbidden');
  });
});

describe('workspace membership (multi-user sharing)', () => {
  async function teamWithMembers() {
    const owner = await makeUser('team-owner@example.com', 'Team Owner');
    const member = await makeUser('team-member@example.com', 'Team Member');
    const created = await owner.client.post('/api/workspaces', { name: 'Shared Team' });
    const team = (await created.json()) as { id: string };
    const added = await owner.client.post(`/api/workspaces/${team.id}/members`, {
      email: 'TEAM-member@example.com',
      role: 'member',
    });
    expect(added.status).toBe(201);
    return { owner, member, teamId: team.id };
  }

  it('adds registered users by normalized email; duplicates and unknown emails fail', async () => {
    const { owner, member, teamId } = await teamWithMembers();

    // The member sees the team workspace with role=member; default activation stays personal.
    const memberMe = (await (await member.client.get('/api/auth/me')).json()) as {
      workspace: { id: string };
      workspaces: Array<{ id: string; role: string }>;
    };
    expect(memberMe.workspace.id).toBe(memberMe.workspaces[0].id);
    expect(memberMe.workspaces.map((workspace) => workspace.role)).toEqual(['owner', 'member']);

    const duplicate = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'team-member@example.com',
    });
    expect(duplicate.status).toBe(409);
    expect((await errorOf(duplicate)).code).toBe('conflict');

    const unknown = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'ghost@example.com',
    });
    expect(unknown.status).toBe(404);

    const asOwner = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'ghost2@example.com',
      role: 'owner',
    });
    expect(asOwner.status).toBe(400);

    // Plain members cannot manage membership.
    const forbidden = await member.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'ghost3@example.com',
    });
    expect(forbidden.status).toBe(403);
    void owner;
  });

  it('refuses members on personal workspaces', async () => {
    const owner = await makeUser('solo@example.com', 'Solo');
    const other = await makeUser('solo-target@example.com', 'Solo Target');
    const refused = await owner.client.post(`/api/workspaces/${owner.personalWorkspaceId}/members`, {
      email: 'solo-target@example.com',
    });
    expect(refused.status).toBe(409);
    void other;
  });

  it('reads the member list with any membership; detail 404s for outsiders', async () => {
    const { member, teamId } = await teamWithMembers();
    const detail = await member.client.get(`/api/workspaces/${teamId}`);
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as {
      workspace: { role: string };
      members: Array<{ email: string; role: string }>;
    };
    expect(body.workspace.role).toBe('member');
    expect(body.members.map((m) => m.role)).toEqual(['owner', 'member']);

    const outsider = await makeUser('outsider@example.com', 'Outsider');
    const refused = await outsider.client.get(`/api/workspaces/${teamId}`);
    expect(refused.status).toBe(404);
  });

  it('changes roles (owner/admin only) and blocks touching the owner row', async () => {
    const { owner, member, teamId } = await teamWithMembers();

    const promoted = await owner.client.patch(`/api/workspaces/${teamId}/members/${member.userId}`, {
      role: 'admin',
    });
    expect(promoted.status).toBe(200);

    const list = await member.client.get(`/api/workspaces/${teamId}`);
    const members = ((await list.json()) as { members: Array<{ userId: string; role: string }> }).members;
    expect(members.find((m) => m.userId === member.userId)?.role).toBe('admin');

    const ownerRow = members.find((m) => m.role === 'owner')!;
    const demoteOwner = await member.client.patch(
      `/api/workspaces/${teamId}/members/${ownerRow.userId}`,
      { role: 'member' },
    );
    expect(demoteOwner.status).toBe(409);
  });

  it('transfers ownership: old owner becomes admin; only the owner can transfer', async () => {
    const { owner, member, teamId } = await teamWithMembers();

    const forbidden = await member.client.patch(
      `/api/workspaces/${teamId}/members/${member.userId}`,
      { role: 'owner' },
    );
    expect(forbidden.status).toBe(403);

    const transfer = await owner.client.patch(`/api/workspaces/${teamId}/members/${member.userId}`, {
      role: 'owner',
    });
    expect(transfer.status).toBe(200);

    const list = await owner.client.get(`/api/workspaces/${teamId}`);
    const members = ((await list.json()) as { members: Array<{ userId: string; role: string }> }).members;
    expect(members.find((m) => m.userId === member.userId)?.role).toBe('owner');
    expect(members.find((m) => m.userId === owner.userId)?.role).toBe('admin');

    // The demoted old owner can no longer transfer back.
    const after = await owner.client.patch(`/api/workspaces/${teamId}/members/${owner.userId}`, {
      role: 'owner',
    });
    expect(after.status).toBe(403);
  });

  it('removes members; the owner is irremovable and cannot leave without transfer', async () => {
    const { owner, member, teamId } = await teamWithMembers();

    const removeOwner = await owner.client.delete(
      `/api/workspaces/${teamId}/members/${owner.userId}`,
    );
    expect(removeOwner.status).toBe(409);

    // Self-leave as plain member works.
    const leave = await member.client.delete(`/api/workspaces/${teamId}/members/${member.userId}`);
    expect(leave.status).toBe(200);
    const afterLeave = await member.client.get(`/api/workspaces/${teamId}`);
    expect(afterLeave.status).toBe(404);

    // Re-add, then owner removes them.
    const reAdd = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'team-member@example.com',
    });
    expect(reAdd.status).toBe(201);
    const remove = await owner.client.delete(
      `/api/workspaces/${teamId}/members/${member.userId}`,
    );
    expect(remove.status).toBe(200);

    // Re-add the member, then verify a plain member cannot remove others.
    const reAdded = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'team-member@example.com',
    });
    expect(reAdded.status).toBe(201);
    const second = await makeUser('team-second@example.com', 'Second');
    await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'team-second@example.com',
    });
    const memberForbidden = await member.client.delete(
      `/api/workspaces/${teamId}/members/${second.userId}`,
    );
    expect(memberForbidden.status).toBe(403);
  });
});

describe('workspace rename', () => {
  it('allows the owner and admins, refuses plain members and outsiders', async () => {
    const owner = await makeUser('rename-owner@example.com', 'Rename Owner');
    const admin = await makeUser('rename-admin@example.com', 'Rename Admin');
    const member = await makeUser('rename-member@example.com', 'Rename Member');
    const outsider = await makeUser('rename-outsider@example.com', 'Rename Outsider');

    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Original Name' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    expect(
      (await owner.client.post(`/api/workspaces/${teamId}/members`, {
        email: 'rename-admin@example.com',
        role: 'admin',
      })).status,
    ).toBe(201);
    expect(
      (await owner.client.post(`/api/workspaces/${teamId}/members`, {
        email: 'rename-member@example.com',
        role: 'member',
      })).status,
    ).toBe(201);

    // Owner renames.
    const byOwner = await owner.client.patch(`/api/workspaces/${teamId}`, { name: 'Owner Named' });
    expect(byOwner.status).toBe(200);
    expect((await byOwner.json() as { name: string }).name).toBe('Owner Named');
    let persisted = await harness.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, teamId));
    expect(persisted[0]?.name).toBe('Owner Named');

    // Admin renames too.
    const byAdmin = await admin.client.patch(`/api/workspaces/${teamId}`, { name: 'Admin Named' });
    expect(byAdmin.status).toBe(200);
    expect((await byAdmin.json() as { name: string }).name).toBe('Admin Named');
    persisted = await harness.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, teamId));
    expect(persisted[0]?.name).toBe('Admin Named');

    // Plain member is refused; an outsider cannot even address the workspace.
    const byMember = await member.client.patch(`/api/workspaces/${teamId}`, { name: 'Nope' });
    expect(byMember.status).toBe(403);
    expect((await errorOf(byMember)).code).toBe('forbidden');
    const byOutsider = await outsider.client.patch(`/api/workspaces/${teamId}`, { name: 'Nope' });
    expect(byOutsider.status).toBe(404);

    // Blank / over-long names are validation errors.
    const blank = await owner.client.patch(`/api/workspaces/${teamId}`, { name: '   ' });
    expect(blank.status).toBe(400);
    const long = await owner.client.patch(`/api/workspaces/${teamId}`, { name: 'x'.repeat(81) });
    expect(long.status).toBe(400);

    // Every accepted rename is audited.
    const audits = await harness.db
      .select({ action: auditEvents.action, summary: auditEvents.summary })
      .from(auditEvents)
      .where(and(eq(auditEvents.workspaceId, teamId), eq(auditEvents.action, 'workspace.rename')));
    expect(audits.map((row) => row.summary)).toEqual(['name=Owner Named', 'name=Admin Named']);
  });
});
describe('member search for the add-member combobox', () => {
  async function searchTeam() {
    const owner = await makeUser('search-owner@example.com', 'Search Owner');
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Search Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    return { owner, teamId };
  }

  it('returns every matching user, flagging members and disabled accounts', async () => {
    const { owner, teamId } = await searchTeam();
    const alice = await makeUser('alice@example.com', 'Alice Aardvark');
    const bob = await makeUser('bob@example.com', 'Bob Baker');
    const carol = await makeUser('carol@example.com', 'Carol Coworker');

    // Alice joins; Carol is disabled by the System Administrator.
    const added = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'alice@example.com',
    });
    expect(added.status).toBe(201);
    const admin = await adminClient();
    const disabled = await admin.put(`/api/ops/users/${carol.userId}/disabled`, { disabled: true });
    expect(disabled.status).toBe(200);

    // A member hit is still returned — flagged as already a member.
    const byName = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=aardvark`);
    expect(byName.status).toBe(200);
    const nameHits = (await byName.json()) as {
      users: Array<{ userId: string; email: string; isMember: boolean; disabled: boolean }>;
    };
    expect(nameHits.users).toEqual([
      { userId: alice.userId, email: 'alice@example.com', displayName: 'Alice Aardvark', isMember: true, disabled: false },
    ]);

    // Case-insensitive email substring hit on a plain non-member.
    const byEmail = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=BOB@EXAMPLE`);
    const emailHits = (await byEmail.json()) as { users: Array<{ email: string; isMember: boolean; disabled: boolean }> };
    expect(emailHits.users).toEqual([
      { userId: bob.userId, email: 'bob@example.com', displayName: 'Bob Baker', isMember: false, disabled: false },
    ]);

    // Disabled accounts are searchable and flagged as such.
    const byDisabled = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=carol`);
    const disabledHits = (await byDisabled.json()) as { users: Array<{ email: string; isMember: boolean; disabled: boolean }> };
    expect(disabledHits.users).toEqual([
      { userId: carol.userId, email: 'carol@example.com', displayName: 'Carol Coworker', isMember: false, disabled: true },
    ]);

    // The acting owner themselves is searchable too (already a member).
    const bySelf = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=search-owner`);
    const selfHits = (await bySelf.json()) as { users: Array<{ isMember: boolean }> };
    expect(selfHits.users.length).toBe(1);
    expect(selfHits.users[0]!.isMember).toBe(true);

    // LIKE metacharacters match literally, not as wildcards.
    const wildcard = await owner.client.get(
      `/api/workspaces/${teamId}/members/search?q=${encodeURIComponent('%')}`,
    );
    expect(((await wildcard.json()) as { users: unknown[] }).users).toEqual([]);

    // Ordering: members first (name asc), then enabled non-members, disabled last.
    const ordered = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=e`);
    const orderedHits = (await ordered.json()) as { users: Array<{ email: string; isMember: boolean; disabled: boolean }> };
    expect(orderedHits.users.map((user) => user.email)).toEqual([
      'alice@example.com', // member, Alice Aardvark
      'search-owner@example.com', // member, Search Owner
      'admin@example.com', // Admin (non-member, enabled)
      'bob@example.com', // Bob Baker (non-member, enabled)
      'carol@example.com', // disabled, last
    ]);
    expect(orderedHits.users.map((user) => user.disabled)).toEqual([false, false, false, false, true]);
    void admin;
  });

  it('is manage-only; outsiders 404; blank query is a validation error', async () => {
    const { owner, teamId } = await searchTeam();
    const member = await makeUser('search-member@example.com', 'Search Member');
    await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'search-member@example.com',
    });
    const outsider = await makeUser('search-outsider@example.com', 'Outsider');

    const forbidden = await member.client.get(`/api/workspaces/${teamId}/members/search?q=bob`);
    expect(forbidden.status).toBe(403);

    const missing = await outsider.client.get(`/api/workspaces/${teamId}/members/search?q=bob`);
    expect(missing.status).toBe(404);

    const blank = await owner.client.get(`/api/workspaces/${teamId}/members/search?q=${' '}`);
    expect(blank.status).toBe(400);
    expect((await errorOf(blank)).code).toBe('validation_error');
  });
});
describe('moving voice sessions between workspaces', () => {
  it('rewrites every session-scoped workspace_id, re-links tags, keeps shares working, and audits both sides', async () => {
    const owner = await makeUser('mover@example.com', 'Mover');
    const teammate = await makeUser('landing@example.com', 'Landing');
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Move Source' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const joined = await owner.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'landing@example.com',
    });
    expect(joined.status).toBe(201);

    // Upload, tag and share the session inside the TEAM workspace context.
    const sessionId = await createSession(owner.client, teamId);
    const tag = await owner.client.post('/api/tags', { name: 'q3-review' }, { 'x-workspace-id': teamId });
    expect(tag.status).toBe(201);
    const tagId = ((await tag.json()) as { tag: { id: string } }).tag.id;
    const assign = await owner.client.put(
      `/api/sessions/${sessionId}/tags`,
      { tagIds: [tagId] },
      { 'x-workspace-id': teamId },
    );
    expect(assign.status).toBe(200);
    const share = await owner.client.post(
      `/api/sessions/${sessionId}/shares`,
      { includeTranscript: false },
      { 'x-workspace-id': teamId },
    );
    expect(share.status).toBe(201);
    const { shareId, urlToken } = (await share.json()) as { shareId: string; urlToken: string };

    // A teammate with team membership sees the session there.
    const before = await teammate.client.get(`/api/sessions/${sessionId}`, { 'x-workspace-id': teamId });
    expect(before.status).toBe(200);

    // Move it out of the team into the owner's Personal Workspace: the request
    // is made under the team context, the target is another own membership.
    const moved = await owner.client.post(
      `/api/sessions/${sessionId}/move`,
      { targetWorkspaceId: owner.personalWorkspaceId },
      { 'x-workspace-id': teamId },
    );
    expect(moved.status).toBe(200);

    const gone = await teammate.client.get(`/api/sessions/${sessionId}`, { 'x-workspace-id': teamId });
    expect(gone.status).toBe(404);
    const arrived = await owner.client.get(`/api/sessions/${sessionId}`);
    expect(arrived.status).toBe(200);

    // Every denormalized row now points at the target workspace.
    const db = harness.db;
    const targetWorkspaceId = owner.personalWorkspaceId;
    expect((await db.select().from(voiceSessions).where(eq(voiceSessions.id, sessionId)))[0]?.workspaceId).toBe(
      targetWorkspaceId,
    );
    const recordingRows = await db.select().from(recordings).where(eq(recordings.voiceSessionId, sessionId));
    expect(recordingRows.length).toBeGreaterThan(0);
    expect(recordingRows.every((row) => row.workspaceId === targetWorkspaceId)).toBe(true);
    expect(
      (await db.select().from(processingStages).where(eq(processingStages.voiceSessionId, sessionId))).every(
        (row) => row.workspaceId === targetWorkspaceId,
      ),
    ).toBe(true);
    expect(
      (await db.select().from(transcripts).where(eq(transcripts.voiceSessionId, sessionId))).every(
        (row) => row.workspaceId === targetWorkspaceId,
      ),
    ).toBe(true);
    expect(
      (await db.select().from(notes).where(eq(notes.voiceSessionId, sessionId))).every(
        (row) => row.workspaceId === targetWorkspaceId,
      ),
    ).toBe(true);
    const shareRows = await db.select().from(shares).where(eq(shares.voiceSessionId, sessionId));
    expect(shareRows[0]?.workspaceId).toBe(targetWorkspaceId);

    // The public share link survives the move (token-based, workspace-agnostic).
    const publicRead = await fetch(`${harness.baseUrl}/api/public/shares/${shareId}?token=${encodeURIComponent(urlToken)}`);
    expect(publicRead.status).toBe(200);

    // The tag was re-created in the target workspace under the same name.
    const tagLink = (
      await db.select().from(voiceSessionTags).where(eq(voiceSessionTags.voiceSessionId, sessionId))
    )[0];
    const movedTag = (await db.select().from(tags).where(eq(tags.id, tagLink!.tagId)))[0];
    expect(movedTag?.workspaceId).toBe(targetWorkspaceId);
    expect(movedTag?.name).toBe('q3-review');
    const oldTag = (
      await db
        .select()
        .from(tags)
        .where(and(eq(tags.id, tagId), eq(tags.workspaceId, targetWorkspaceId)))
    )[0];
    expect(oldTag).toBeUndefined();

    // Audit events on both sides.
    const audits = await db
      .select({ action: auditEvents.action, workspaceId: auditEvents.workspaceId })
      .from(auditEvents)
      .where(eq(auditEvents.resourceId, sessionId));
    expect(audits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'voice_session.move_out', workspaceId: teamId }),
        expect.objectContaining({ action: 'voice_session.move_in', workspaceId: targetWorkspaceId }),
      ]),
    );
  });

  it('enforces the authority matrix: creator or admin may move out; target membership required', async () => {
    const creator = await makeUser('creator@example.com', 'Creator');
    const teammate = await makeUser('teammate@example.com', 'Teammate');

    const teamCreated = await creator.client.post('/api/workspaces', { name: 'Creator Team' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const added = await creator.client.post(`/api/workspaces/${teamId}/members`, {
      email: 'teammate@example.com',
    });
    expect(added.status).toBe(201);

    const sessionId = await createSession(creator.client, teamId);

    // A non-creator plain member cannot move someone else's session out.
    const forbidden = await teammate.client.post(
      `/api/sessions/${sessionId}/move`,
      { targetWorkspaceId: teammate.personalWorkspaceId },
      { 'x-workspace-id': teamId },
    );
    expect(forbidden.status).toBe(403);
    expect((await errorOf(forbidden)).code).toBe('forbidden');

    // The creator may move it into their own Personal Workspace.
    const moved = await creator.client.post(
      `/api/sessions/${sessionId}/move`,
      { targetWorkspaceId: creator.personalWorkspaceId },
      { 'x-workspace-id': teamId },
    );
    expect(moved.status).toBe(200);

    // Moving it onward into a workspace the actor does not belong to is refused.
    const notMember = await creator.client.post(`/api/sessions/${sessionId}/move`, {
      targetWorkspaceId: teammate.personalWorkspaceId,
    });
    expect(notMember.status).toBe(403);

    // Unknown target.
    const missing = await creator.client.post(`/api/sessions/${sessionId}/move`, {
      targetWorkspaceId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missing.status).toBe(404);

    // Same-workspace move is a conflict.
    const same = await creator.client.post(`/api/sessions/${sessionId}/move`, {
      targetWorkspaceId: creator.personalWorkspaceId,
    });
    expect(same.status).toBe(409);
  });

  it('rejects recycled sessions and unknown session ids', async () => {
    const owner = await makeUser('recycler@example.com', 'Recycler');
    const teamCreated = await owner.client.post('/api/workspaces', { name: 'Recycle Target' });
    const teamId = ((await teamCreated.json()) as { id: string }).id;
    const sessionId = await createSession(owner.client);

    const deleted = await owner.client.post(`/api/sessions/${sessionId}/delete`, {});
    expect(deleted.status).toBe(200);

    const recycled = await owner.client.post(`/api/sessions/${sessionId}/move`, {
      targetWorkspaceId: teamId,
    });
    expect(recycled.status).toBe(409);

    const missing = await owner.client.post('/api/sessions/00000000-0000-4000-8000-000000000001/move', {
      targetWorkspaceId: teamId,
    });
    expect(missing.status).toBe(404);
  });
});
