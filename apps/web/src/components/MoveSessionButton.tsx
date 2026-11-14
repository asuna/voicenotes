'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

interface MePayload {
  workspace: { id: string; name: string };
  workspaces: Array<{ id: string; name: string; kind: string; role: string; memberCount: number }>;
}

/** Menu width (w-56), the viewport gap kept around it and its height bounds. */
const MENU_WIDTH = 224;
const MENU_GAP = 8;
const MENU_MAX_HEIGHT = 320;
const MENU_MIN_HEIGHT = 120;

/**
 * Moves a voice session into another workspace the actor belongs to
 * (POST /api/sessions/:id/move). The target list loads from /api/auth/me on
 * open; after a successful move the session no longer lives in the active
 * workspace, so we return to the sessions list.
 *
 * The menu is portalled to body with fixed positioning, so its geometry is
 * clamped to the viewport: it opens on the side with more room, stays inside
 * the left/right edges, and scrolls when the workspace list is long. Without
 * that it opened upward from a header near the top of the screen and ended up
 * partly off-screen, where targets could not be clicked.
 */
export function MoveSessionButton({ dict, sessionId }: { dict: Dictionary; sessionId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<Array<{ id: string; name: string }>>([]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(
    null,
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  async function toggle() {
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) {
        const left = Math.max(
          MENU_GAP,
          Math.min(rect.left, window.innerWidth - MENU_WIDTH - MENU_GAP),
        );
        const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP * 2;
        const spaceAbove = rect.top - MENU_GAP * 2;
        // Flip to the side with more room and cap the height to it, so a long
        // workspace list scrolls inside the menu instead of leaving the screen.
        const maxHeight = (space: number) =>
          Math.min(Math.max(space, MENU_MIN_HEIGHT), MENU_MAX_HEIGHT);
        if (spaceBelow >= spaceAbove) {
          setPos({ left, top: rect.bottom + MENU_GAP, maxHeight: maxHeight(spaceBelow) });
        } else {
          setPos({
            left,
            bottom: window.innerHeight - rect.top + MENU_GAP,
            maxHeight: maxHeight(spaceAbove),
          });
        }
      }
      setFailed(false);
      const response = await apiFetch('/api/auth/me');
      if (response?.ok) {
        const me = (await response.json()) as MePayload;
        setTargets(me.workspaces.filter((workspace) => workspace.id !== me.workspace.id));
      }
    }
    setOpen((prev) => !prev);
  }

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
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

  async function moveTo(targetWorkspaceId: string) {
    setPending(true);
    setFailed(false);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/move`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetWorkspaceId }),
      });
      if (!response.ok) {
        setFailed(true);
        return;
      }
      setOpen(false);
      showToast(dict.sessions.sessionMoved);
      router.push('/sessions');
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  const menu =
    pos && open
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={dict.sessions.moveTo}
            className="ds-card fixed z-[60] w-56 overflow-y-auto p-1.5"
            style={{ left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
            data-testid="move-session-menu"
          >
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
                  disabled={pending}
                  onClick={() => void moveTo(target.id)}
                  data-testid={`move-session-target-${target.id}`}
                >
                  <Icon name="forward" size={14} />
                  <span className="min-w-0 flex-1 truncate">{target.name}</span>
                </button>
              ))
            )}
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
        className="btn"
        onClick={() => void toggle()}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={pending}
        data-testid="session-move"
      >
        {pending ? dict.providers.saving : dict.sessions.move}
      </button>
      {menu}
    </>
  );
}
