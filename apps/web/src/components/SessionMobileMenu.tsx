'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { ConfirmPopover } from '@/components/ui/confirm-popover';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

interface TagDto {
  id: string;
  name: string;
}

/**
 * Mobile (below-lg) session actions as a multi-level ⋯ menu:
 *   root: edit title / tags › / move › / delete
 *   tags: toggle existing tags, create new ones
 *   move: pick a target workspace
 * Replaces the stacked inline buttons that wasted half the header.
 */
export function SessionMobileMenu({
  dict,
  sessionId,
  sessionTitle,
  allTags,
  sessionTagIds,
  onEditTitle,
}: {
  dict: Dictionary;
  sessionId: string;
  sessionTitle: string;
  allTags: TagDto[];
  sessionTagIds: string[];
  onEditTitle: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<'root' | 'tags' | 'move'>('root');
  const [pos, setPos] = useState<{ right: number; top: number } | null>(null);
  const [targets, setTargets] = useState<Array<{ id: string; name: string }>>([]);
  const [tagIds, setTagIds] = useState<string[]>(sessionTagIds);
  const [newTag, setNewTag] = useState('');
  // The create field appears only after the "+ add" step, like the desktop bar.
  const [addingTag, setAddingTag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTagIds(sessionTagIds);
  }, [sessionTagIds]);

  async function toggle() {
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) setPos({ right: window.innerWidth - rect.right, top: rect.bottom + 6 });
      setLevel('root');
      setFailed(false);
      const me = await apiFetch('/api/auth/me');
      if (me?.ok) {
        const body = (await me.json()) as {
          workspace: { id: string };
          workspaces: Array<{ id: string; name: string }>;
        };
        setTargets(body.workspaces.filter((w) => w.id !== body.workspace.id));
      }
    }
    setOpen((prev) => !prev);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Element;
      // Confirm popovers are portalled outside this menu; keep it open while
      // the user answers them.
      if (
        menuRef.current?.contains(target) ||
        buttonRef.current?.contains(target) ||
        target.closest('[data-radix-popper-content-wrapper]')
      ) {
        return;
      }
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function call(action: () => Promise<Response>): Promise<boolean> {
    setBusy(true);
    setFailed(false);
    try {
      const response = await action();
      if (!response.ok) {
        setFailed(true);
        return false;
      }
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function move(targetWorkspaceId: string) {
    if (
      await call(() =>
        apiFetch(`/api/sessions/${sessionId}/move`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ targetWorkspaceId }),
        }),
      )
    ) {
      setOpen(false);
      router.push('/sessions');
      router.refresh();
    }
  }

  async function deleteSession() {
    if (
      await call(() => apiFetch(`/api/sessions/${sessionId}/delete`, { method: 'POST' }))
    ) {
      setOpen(false);
      router.push('/sessions');
      router.refresh();
    }
  }

  async function toggleTag(tagId: string) {
    const next = tagIds.includes(tagId)
      ? tagIds.filter((id) => id !== tagId)
      : [...tagIds, tagId];
    if (
      await call(() =>
        apiFetch(`/api/sessions/${sessionId}/tags`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tagIds: next }),
        }),
      )
    ) {
      setTagIds(next);
      router.refresh();
    }
  }

  async function createTag(event: React.FormEvent) {
    event.preventDefault();
    const name = newTag.trim();
    if (!name || busy) return;
    const created = await call(() =>
      apiFetch('/api/tags', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      }),
    );
    if (!created) return;
    const payload = (await (
      await apiFetch('/api/tags')
    ).json()) as { tags: Array<{ id: string; name: string }> };
    const fresh = payload.tags.find((tag) => tag.name === name);
    if (!fresh) {
      await loadTagsRefresh();
      return;
    }
    const next = [...tagIds, fresh.id];
    if (
      await call(() =>
        apiFetch(`/api/sessions/${sessionId}/tags`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tagIds: next }),
        }),
      )
    ) {
      setTagIds(next);
      setNewTag('');
      router.refresh();
    }
  }

  /** Deleting a tag is workspace-wide, so it asks first. */
  async function deleteTag(tag: { id: string; name: string }) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await apiFetch(`/api/tags/${tag.id}`, { method: 'DELETE' });
      if (!response.ok) {
        setFailed(true);
        return;
      }
      setTagIds((prev) => prev.filter((id) => id !== tag.id));
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function loadTagsRefresh() {
    router.refresh();
  }

  const menu = open
    ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={dict.sessions.more}
          className="ds-card fixed z-[60] w-60 p-1.5"
          style={{ right: pos?.right, top: pos?.top }}
          data-testid="session-mobile-menu"
        >
          {level === 'root' ? (
            <>
              <button
                type="button"
                role="menuitem"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => {
                  setOpen(false);
                  onEditTitle();
                }}
                data-testid="menu-edit-title"
              >
                <Icon name="edit" size={14} />
                <span>{dict.sessions.editTitle}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setLevel('tags')}
                data-testid="menu-edit-tags"
              >
                <Icon name="note" size={14} />
                <span className="min-w-0 flex-1 truncate">{dict.sessions.editTags}</span>
                <Icon name="forward" size={12} className="flex-none opacity-50" />
              </button>
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setLevel('move')}
                data-testid="menu-move"
              >
                <Icon name="forward" size={14} />
                <span className="min-w-0 flex-1 truncate">{dict.sessions.moveTo}</span>
                <Icon name="forward" size={12} className="flex-none opacity-50" />
              </button>
              <div className="my-1 border-t border-border" />
              <ConfirmPopover
                testId="menu-delete"
                title={dict.sessions.deleteSession}
                description={dict.sessions.deleteConfirm}
                confirmLabel={dict.sessions.deleteConfirmAction}
                cancelLabel={dict.transcriptEdit.cancel}
                onConfirm={() => deleteSession()}
                trigger={
                  <button
                    type="button"
                    role="menuitem"
                    className="ds-sb-link w-full hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    style={{ color: 'inherit' }}
                    data-testid="menu-delete"
                  >
                    <Icon name="logout" size={14} />
                    <span>{dict.sessions.deleteSession}</span>
                  </button>
                }
              />
            </>
          ) : null}

          {level === 'tags' ? (
            <>
              <button
                type="button"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setLevel('root')}
                data-testid="menu-tags-back"
              >
                <Icon name="back" size={14} />
                <span className="min-w-0 flex-1 truncate font-semibold">{dict.sessions.editTags}</span>
              </button>
              {allTags.map((tag) => {
                const active = tagIds.includes(tag.id);
                return (
                  <span key={tag.id} className="flex items-center gap-0.5">
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={active}
                      className="ds-sb-link w-full"
                      style={{ color: 'inherit' }}
                      disabled={busy}
                      onClick={() => void toggleTag(tag.id)}
                      data-testid={`menu-tag-${tag.id}`}
                    >
                      <span className="w-4 flex-none text-center">{active ? '✓' : ''}</span>
                      <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                    </button>
                    <ConfirmPopover
                      testId={`menu-tag-delete-${tag.id}`}
                      title={dict.sessions.deleteTag.replace('{tag}', tag.name)}
                      description={dict.sessions.deleteTagConfirm}
                      confirmLabel={dict.sessions.deleteConfirmAction}
                      cancelLabel={dict.transcriptEdit.cancel}
                      onConfirm={() => deleteTag(tag)}
                      trigger={
                        <button
                          type="button"
                          className="ds-sb-link flex-none ds-btn-icon"
                          aria-label={dict.sessions.deleteTag.replace('{tag}', tag.name)}
                          title={dict.sessions.deleteTag.replace('{tag}', tag.name)}
                          disabled={busy}
                          data-testid={`menu-tag-delete-${tag.id}`}
                        >
                          <Icon name="close" size={13} />
                        </button>
                      }
                    />
                  </span>
                );
              })}
              {addingTag ? (
                <form className="mt-1 flex items-center gap-1 px-1" onSubmit={(e) => void createTag(e)}>
                  <input
                    autoFocus
                    type="text"
                    className="ds-input text-xs"
                    style={{ minHeight: 28 }}
                    value={newTag}
                    maxLength={60}
                    placeholder={dict.sessions.tagPlaceholder}
                    aria-label={dict.sessions.tagPlaceholder}
                    onChange={(event) => setNewTag(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        setNewTag('');
                        setAddingTag(false);
                      }
                    }}
                    data-testid="menu-tag-new"
                  />
                  <button
                    type="submit"
                    className="ds-btn ds-btn-ghost ds-btn-sm"
                    disabled={busy || !newTag.trim()}
                    data-testid="menu-tag-add"
                  >
                    {dict.transcriptEdit.save}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn-ghost ds-btn-sm"
                    onClick={() => {
                      setNewTag('');
                      setAddingTag(false);
                    }}
                    data-testid="menu-tag-cancel"
                  >
                    {dict.transcriptEdit.cancel}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="ds-sb-link mt-1 w-full"
                  style={{ color: 'inherit' }}
                  onClick={() => setAddingTag(true)}
                  data-testid="menu-tag-new-toggle"
                >
                  <Icon name="plus" size={13} />
                  <span>{dict.sessions.tagAdd}</span>
                </button>
              )}
            </>
          ) : null}

          {level === 'move' ? (
            <>
              <button
                type="button"
                className="ds-sb-link w-full"
                style={{ color: 'inherit' }}
                onClick={() => setLevel('root')}
                data-testid="menu-move-back"
              >
                <Icon name="back" size={14} />
                <span className="min-w-0 flex-1 truncate font-semibold">{dict.sessions.moveTo}</span>
              </button>
              {targets.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-fg-muted">{dict.workspaces.personalHint}</div>
              ) : (
                targets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    role="menuitem"
                    className="ds-sb-link w-full"
                    style={{ color: 'inherit' }}
                    disabled={busy}
                    onClick={() => void move(target.id)}
                    data-testid={`menu-move-${target.id}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{target.name}</span>
                  </button>
                ))
              )}
            </>
          ) : null}

          {failed ? (
            <p className="mt-1 px-2 text-[10px] text-[var(--danger)]" role="alert">
              {dict.sessions.moveFailed}
            </p>
          ) : null}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={dict.sessions.more}
        title={dict.sessions.more}
        onClick={() => void toggle()}
        className="ds-btn ds-btn-ghost ds-btn-sm flex-none font-bold leading-none"
        data-testid="session-more"
      >
        ⋯
      </button>
      {menu}
    </>
  );
}
