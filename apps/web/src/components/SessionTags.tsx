'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { showToast } from '@/lib/toast';
import type { Dictionary } from '@/lib/i18n';

export function SessionTags({
  dict,
  sessionId,
  allTags,
  currentTagIds,
}: {
  dict: Dictionary;
  sessionId: string;
  allTags: Array<{ id: string; name: string }>;
  currentTagIds: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(currentTagIds);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(tagIds: string[], previousIds: string[]) {
    setBusy(true);
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/tags`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tagIds }),
      });
      if (!response.ok) {
        setSelected(previousIds);
        showToast(dict.sessions.tagsUpdateFailed, 'error');
        return;
      }
      showToast(dict.sessions.tagsUpdated);
      router.refresh();
    } catch {
      setSelected(previousIds);
      showToast(dict.sessions.tagsUpdateFailed, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function createTag() {
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const response = await apiFetch('/api/tags', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
      if (response?.ok) {
        const body = (await response.json()) as { tag: { id: string } };
        const next = [...selected, body.tag.id];
        setSelected(next);
        await save(next, selected);
        setNewName('');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="session-tags" data-testid="session-tags">
      {allTags.length > 0 ? (
        <div className="tag-list">
          {allTags.map((tag) => {
            const active = selected.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                className="btn"
                aria-pressed={active}
                disabled={busy}
                onClick={() => {
                  const next = active ? selected.filter((id) => id !== tag.id) : [...selected, tag.id];
                  setSelected(next);
                  void save(next, selected);
                }}
              >
                {active ? '✓ ' : ''}
                {tag.name}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="tag-create">
        <input
          type="text"
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder={dict.transcriptEdit.renameSpeaker === '' ? '' : '标签名 / tag name'}
          aria-label="tag name"
          maxLength={60}
        />
        <button type="button" className="btn" disabled={busy || !newName.trim()} onClick={() => void createTag()}>
          + tag
        </button>
      </div>
    </div>
  );
}
