'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, clearWorkspaceCookie } from '@/lib/api-client';
import { Combobox } from '@/components/ui/combobox';
import type { Dictionary } from '@/lib/i18n';
import { SelectCombobox } from '@/components/ui/select-combobox';

interface MemberDto {
  userId: string;
  email: string;
  displayName: string;
  role: 'owner' | 'admin' | 'member';
}

interface DetailPayload {
  workspace: { workspaceId: string; name: string; kind: 'personal' | 'team'; role: string };
  members: MemberDto[];
}

function memberCount(dict: Dictionary, n: number): string {
  return dict.workspaces.memberCount.replace('{n}', String(n));
}

/**
 * Workspace administration on the settings page: rename, member list, add
 * members by email of registered users, role changes, ownership transfer,
 * removal and leaving. Personal workspaces only render the hint — membership
 * management is a Team Workspace capability.
 */
export function WorkspaceMembers({
  dict,
  workspaceId,
  currentUserId,
}: {
  dict: Dictionary;
  workspaceId: string;
  currentUserId: string;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<
    Array<{ userId: string; email: string; displayName: string; isMember: boolean; disabled: boolean }>
  >([]);
  const [searchFailed, setSearchFailed] = useState(false);
  const [selectedUser, setSelectedUser] = useState<{ userId: string; email: string; displayName: string } | null>(
    null,
  );
  const [addRole, setAddRole] = useState<'admin' | 'member'>('member');
  const searchRequestId = useRef(0);

  const load = useCallback(async () => {
    const response = await apiFetch(`/api/workspaces/${workspaceId}`);
    if (!response?.ok) {
      setLoadFailed(true);
      return;
    }
    setLoadFailed(false);
    const payload = (await response.json()) as DetailPayload;
    setDetail(payload);
    setName(payload.workspace.name);
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Debounced server-side search for the add-member combobox. The endpoint is
  // manage-only, matching the visibility of the add-member form.
  useEffect(() => {
    const query = searchQuery.trim();
    if (!query) {
      setSearchResults([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    setSearching(true);
    setSearchFailed(false);
    // Sequence token: only the latest request may write results, so a slow
    // response for an earlier keystroke cannot overwrite a newer one.
    const requestId = ++searchRequestId.current;
    const timer = setTimeout(async () => {
      try {
        const response = await apiFetch(
          `/api/workspaces/${workspaceId}/members/search?q=${encodeURIComponent(query)}`,
        );
        if (searchRequestId.current !== requestId) return;
        const payload = (await response.json().catch(() => null)) as {
          users?: Array<{ userId: string; email: string; displayName: string; isMember: boolean; disabled: boolean }>;
        } | null;
        if (response.ok && payload?.users) {
          setSearchResults(payload.users);
          setSearchFailed(false);
        } else {
          // Surface failures (e.g. a stale API build without the search
          // endpoint) instead of showing a misleading "no match".
          setSearchResults([]);
          setSearchFailed(true);
        }
      } catch {
        if (searchRequestId.current !== requestId) return;
        setSearchResults([]);
        setSearchFailed(true);
      } finally {
        if (searchRequestId.current === requestId) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [workspaceId, searchQuery]);
  async function call(action: () => Promise<Response>): Promise<boolean> {
    setPending(true);
    setNotice(null);
    try {
      const response = await action();
      if (!response?.ok) {
        setNotice(dict.workspaces.actionFailed);
        return false;
      }
      return true;
    } catch {
      setNotice(dict.workspaces.actionFailed);
      return false;
    } finally {
      setPending(false);
    }
  }

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === detail?.workspace.name) return;
    if (
      await call(() =>
        apiFetch(`/api/workspaces/${workspaceId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: trimmed }),
        }),
      )
    ) {
      setRenaming(false);
      router.refresh();
    }
  }

  async function addMember(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = (selectedUser?.email ?? searchQuery).trim();
    if (!trimmed || pending) return;
    if (
      await call(() =>
        apiFetch(`/api/workspaces/${workspaceId}/members`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: trimmed, role: addRole }),
        }),
      )
    ) {
      setSearchQuery('');
      setSelectedUser(null);
      setNotice(dict.workspaces.memberAdded);
      await load();
    }
  }

  async function changeRole(userId: string, role: string) {
    if (
      await call(() =>
        apiFetch(`/api/workspaces/${workspaceId}/members/${userId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ role }),
        }),
      )
    ) {
      setNotice(role === 'owner' ? dict.workspaces.ownershipTransferred : dict.workspaces.roleChanged);
      await load();
      router.refresh();
    }
  }

  async function removeMember(userId: string, self: boolean) {
    if (self) {
      if (!window.confirm(dict.workspaces.leaveConfirm)) return;
    } else if (!window.confirm(dict.workspaces.removeConfirm)) {
      return;
    }
    if (
      await call(() =>
        apiFetch(`/api/workspaces/${workspaceId}/members/${userId}`, { method: 'DELETE' }),
      )
    ) {
      if (self) {
        // The active selection no longer belongs to us; fall back to default.
        clearWorkspaceCookie();
        router.refresh();
        return;
      }
      setNotice(dict.workspaces.memberRemoved);
      await load();
    }
  }

  if (loadFailed) {
    return (
      <section className="content-panel" aria-labelledby="workspace-title">
        <h2 id="workspace-title" className="section-title">{dict.workspaces.switcherLabel}</h2>
        <p className="page-description" role="alert">{dict.workspaces.actionFailed}</p>
      </section>
    );
  }
  if (!detail) return null;

  const { workspace, members } = detail;
  const canManage = workspace.role === 'owner' || workspace.role === 'admin';
  const roleLabel: Record<MemberDto['role'], string> = {
    owner: dict.workspaces.roleOwner,
    admin: dict.workspaces.roleAdmin,
    member: dict.workspaces.roleMember,
  };

  return (
    <section className="content-panel" aria-labelledby="workspace-title" data-testid="workspace-panel">
      <h2 id="workspace-title" className="section-title">
        {dict.workspaces.switcherLabel}
        <span className="ml-2 text-xs font-normal text-fg-muted">
          {workspace.kind === 'personal' ? dict.workspaces.personalBadge : dict.workspaces.teamBadge}
          {' · '}
          {memberCount(dict, members.length)}
        </span>
      </h2>

      {workspace.kind === 'personal' ? (
        <p className="page-description">{dict.workspaces.personalHint}</p>
      ) : (
        <>
          <div className="flex items-center gap-2 flex-wrap" data-testid="workspace-name-row">
            {renaming && canManage ? (
              <form className="flex items-center gap-2" onSubmit={rename}>
                <input
                  type="text"
                  className="ds-input text-sm"
                  value={name}
                  maxLength={80}
                  aria-label={dict.workspaces.rename}
                  onChange={(event) => setName(event.target.value)}
                  data-testid="workspace-rename-input"
                />
                <button
                  type="submit"
                  className="ds-btn ds-btn-primary ds-btn-sm"
                  disabled={pending || !name.trim()}
                >
                  {dict.workspaces.renameSave}
                </button>
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost ds-btn-sm"
                  onClick={() => {
                    setRenaming(false);
                    setName(workspace.name);
                  }}
                >
                  ✕
                </button>
              </form>
            ) : (
              <>
                <span className="text-sm font-semibold" data-testid="workspace-name">
                  {workspace.name}
                </span>
                {canManage ? (
                  <button
                    type="button"
                    className="ds-btn ds-btn-ghost ds-btn-sm"
                    onClick={() => setRenaming(true)}
                    data-testid="workspace-rename-toggle"
                  >
                    {dict.workspaces.rename}
                  </button>
                ) : null}
              </>
            )}
          </div>

          {canManage ? (
            <form className="mt-3 flex items-end gap-2 flex-wrap" onSubmit={addMember}>
              <label className="flex flex-col gap-1 text-xs text-fg-muted min-w-0 flex-1">
                {dict.workspaces.searchLabel}
                <Combobox
                  options={searchResults.map((user) => ({
                    value: user.userId,
                    label: user.displayName,
                    description: user.email,
                    badges: [
                      ...(user.isMember
                        ? [{ text: dict.workspaces.memberBadge, tone: 'accent' as const }]
                        : []),
                      ...(user.disabled
                        ? [{ text: dict.workspaces.disabledBadge, tone: 'danger' as const }]
                        : []),
                    ],
                    muted: user.isMember || user.disabled,
                  }))}
                  value={
                    selectedUser
                      ? { value: selectedUser.userId, label: selectedUser.displayName, description: selectedUser.email }
                      : null
                  }
                  onValueChange={(option) =>
                    setSelectedUser(
                      option
                        ? { userId: option.value, email: option.description ?? '', displayName: option.label }
                        : null,
                    )
                  }
                  inputValue={searchQuery}
                  onInputValueChange={setSearchQuery}
                  loading={searching}
                  placeholder={dict.workspaces.searchPlaceholder}
                  emptyText={dict.workspaces.searchNoResults}
                  loadingText={dict.workspaces.searching}
                  ariaLabel={dict.workspaces.searchLabel}
                  inputTestId="workspace-add-member-email"
                  listboxTestId="workspace-search-results"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                {dict.workspaces.roleLabel}
                <SelectCombobox
                  value={addRole}
                  onChange={(next) => setAddRole(next as 'admin' | 'member')}
                  ariaLabel={dict.workspaces.roleLabel}
                  testId="workspace-add-member-role"
                  searchable={false}
                  options={[
                    { value: 'member', label: dict.workspaces.roleMember },
                    { value: 'admin', label: dict.workspaces.roleAdmin },
                  ]}
                />
              </label>
              <button
                type="submit"
                className="ds-btn ds-btn-primary ds-btn-sm"
                disabled={pending || (!selectedUser && !searchQuery.trim())}
                data-testid="workspace-add-member-submit"
              >
                {pending ? dict.workspaces.adding : dict.workspaces.addSubmit}
              </button>
              {selectedUser ? (
                <span className="text-xs text-fg-muted w-full flex items-center gap-1.5">
                  <span className="ds-badge ds-badge-accent" data-testid="workspace-add-member-selected">
                    {selectedUser.displayName} · {selectedUser.email}
                    <button
                      type="button"
                      className="ml-1"
                      aria-label={dict.workspaces.clearSelected}
                      onClick={() => setSelectedUser(null)}
                      data-testid="workspace-add-member-clear"
                    >
                      ✕
                    </button>
                  </span>
                </span>
              ) : null}
              <span className="text-xs text-fg-muted w-full">{dict.workspaces.membersAddHint}</span>
              {searchFailed ? (
                <span className="text-xs text-[var(--danger)] w-full" role="alert" data-testid="workspace-search-failed">
                  {dict.workspaces.searchFailed}
                </span>
              ) : null}
            </form>
          ) : null}

          <ul className="mt-4 flex flex-col gap-1" data-testid="workspace-members">
            {members.map((member) => {
              const isSelf = member.userId === currentUserId;
              return (
                <li
                  key={member.userId}
                  className="flex items-center gap-2 flex-wrap rounded-[var(--radius)] px-2 py-1.5 hover:bg-[var(--surface-muted)]"
                  data-testid={`workspace-member-${member.userId}`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium truncate">
                      {member.displayName}
                      {isSelf ? (
                        <span className="ml-1 text-[10px] font-normal text-fg-muted">
                          ({dict.workspaces.youBadge})
                        </span>
                      ) : null}
                      {' '}
                      <span className="text-xs font-normal text-fg-muted">{member.email}</span>
                    </span>
                  </span>
                  <span className="ds-badge ds-badge-muted" data-testid={`workspace-member-role-badge-${member.userId}`}>{roleLabel[member.role]}</span>
                  {canManage ? (
                    <span className="ml-auto flex items-center gap-1.5 flex-wrap">
                      {member.role !== 'owner' ? (
                        <>
                          <div className="w-32">
                            <SelectCombobox
                              value={member.role}
                              onChange={(next) => void changeRole(member.userId, next)}
                              ariaLabel={`${member.displayName} ${dict.workspaces.roleLabel}`}
                              disabled={pending}
                              testId={`workspace-member-role-${member.userId}`}
                              searchable={false}
                              options={[
                                { value: 'member', label: dict.workspaces.roleMember },
                                { value: 'admin', label: dict.workspaces.roleAdmin },
                              ]}
                            />
                          </div>
                          {workspace.role === 'owner' ? (
                            <button
                              type="button"
                              className="ds-btn ds-btn-ghost ds-btn-sm"
                              disabled={pending}
                              onClick={() => {
                                if (window.confirm(dict.workspaces.makeOwnerConfirm)) {
                                  void changeRole(member.userId, 'owner');
                                }
                              }}
                              data-testid={`workspace-member-make-owner-${member.userId}`}
                            >
                              {dict.workspaces.makeOwner}
                            </button>
                          ) : null}
                          {/* Remove: admins/owners may remove any non-owner
                              member; removing yourself is leaving. */}
                          <button
                            type="button"
                            className="ds-btn ds-btn-ghost ds-btn-sm"
                            style={{ color: 'var(--danger)' }}
                            disabled={pending}
                            onClick={() => {
                              if (window.confirm(dict.workspaces.removeConfirm)) {
                                void removeMember(member.userId, isSelf);
                              }
                            }}
                            data-testid={`workspace-member-remove-${member.userId}`}
                          >
                            {dict.workspaces.removeMember}
                          </button>
                        </>
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {workspace.role !== 'owner' ? (
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                className="btn btn-danger-quiet"
                disabled={pending}
                onClick={() => void removeMember(currentUserId, true)}
                data-testid="workspace-leave"
              >
                {dict.workspaces.leaveWorkspace}
              </button>
            </div>
          ) : null}
        </>
      )}

      {notice ? (
        <p className="mt-2 text-xs text-fg-muted" role="status" data-testid="workspace-notice">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
