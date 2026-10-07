'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

export interface EditableSegment {
  id: string;
  text: string;
  speaker: string | null;
  speakerId: string | null;
  startMs: number;
}

/**
 * Inline transcript editing: per-segment text edit, per-speaker rename,
 * adjacent merge — every mutation carries expectedRevision so a stale client
 * gets a conflict instead of a silent overwrite.
 */
export function TranscriptEditBar({
  dict,
  sessionId,
  revision,
  segments,
  onChanged,
}: {
  dict: Dictionary;
  sessionId: string;
  revision: number;
  segments: EditableSegment[];
  onChanged?: (newRevision: number) => void;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function mutate(path: string, body: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch(path, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response?.ok) {
        const body = (await response.json()) as { revision: number };
        onChanged?.(body.revision);
        router.refresh();
        return true;
      }
      if (response?.status === 409) {
        setError(dict.transcriptEdit.conflict);
      } else {
        setError(dict.errors.fallback);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  function startEdit(segment: EditableSegment) {
    setEditingId(segment.id);
    setDraft(segment.text);
  }

  async function saveEdit() {
    if (!editingId) return;
    const ok = await mutate(`/api/sessions/${sessionId}/transcript`, {
      expectedRevision: revision,
      segments: [{ id: editingId, text: draft }],
    });
    if (ok) setEditingId(null);
  }

  const speakerIds = [...new Set(segments.map((segment) => segment.speakerId).filter(Boolean))];
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  return (
    <div className="transcript-edit" data-testid="transcript-edit">
      {error ? (
        <p className="error-banner" role="alert">
          {error}{' '}
          <button type="button" className="btn" onClick={() => router.refresh()}>
            {dict.note.reload}
          </button>
        </p>
      ) : null}

      {speakerIds.length > 0 ? (
        <div className="speaker-rename">
          {speakerIds.map((speakerId) => {
            const label = segments.find((segment) => segment.speakerId === speakerId)?.speaker ?? speakerId;
            if (renameTarget === speakerId) {
              return (
                <span key={speakerId} className="speaker-rename-form">
                  <input
                    value={renameDraft}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    aria-label={dict.transcriptEdit.renameSpeaker}
                    maxLength={80}
                    data-testid="speaker-rename-input"
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={async () => {
                      const ok = await mutate(`/api/sessions/${sessionId}/speakers/${speakerId}`, {
                        expectedRevision: revision,
                        displayName: renameDraft,
                      });
                      if (ok) setRenameTarget(null);
                    }}
                  >
                    {dict.transcriptEdit.save}
                  </button>
                  <button type="button" className="btn" onClick={() => setRenameTarget(null)}>
                    {dict.transcriptEdit.cancel}
                  </button>
                </span>
              );
            }
            return (
              <button
                key={speakerId}
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setRenameTarget(speakerId);
                  setRenameDraft(label ?? '');
                }}
              >
                {dict.transcriptEdit.renameSpeaker}: {label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Per-segment inline edit row + merge affordance rendered inside the player list. */
export function SegmentEditControls({
  dict,
  sessionId,
  revision,
  segment,
  previousSegmentId,
  onSaved,
}: {
  dict: Dictionary;
  sessionId: string;
  revision: number;
  segment: EditableSegment;
  previousSegmentId: string | null;
  onSaved: (newRevision: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(segment.text);
  const [busy, setBusy] = useState(false);

  if (editing) {
    return (
      <span className="segment-edit-form">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={10_000}
          aria-label={dict.transcriptEdit.edit}
        />
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const response = await apiFetch(`/api/sessions/${sessionId}/transcript`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                expectedRevision: revision,
                segments: [{ id: segment.id, text: draft }],
              }),
            });
            setBusy(false);
            if (response?.ok) {
              const body = (await response.json()) as { revision: number };
              setEditing(false);
              onSaved(body.revision);
            }
          }}
        >
          {dict.transcriptEdit.save}
        </button>
        <button type="button" className="btn" onClick={() => setEditing(false)}>
          {dict.transcriptEdit.cancel}
        </button>
      </span>
    );
  }

  return (
    <span className="segment-edit-controls">
      <button
        type="button"
        className="segment-edit-btn"
        onClick={() => setEditing(true)}
        aria-label={dict.transcriptEdit.edit}
      >
        <Icon name="edit" size={16} />
      </button>
      {previousSegmentId ? (
        <button
          type="button"
          className="segment-edit-btn"
          disabled={busy}
          title={dict.transcriptEdit.merge}
          aria-label={dict.transcriptEdit.merge}
          onClick={async () => {
            setBusy(true);
            const response = await apiFetch(`/api/sessions/${sessionId}/transcript/merge`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                expectedRevision: revision,
                segmentIds: [previousSegmentId, segment.id],
              }),
            });
            setBusy(false);
            if (response?.ok) {
              const body = (await response.json()) as { revision: number };
              onSaved(body.revision);
            }
          }}
        >
          <Icon name="merge" size={16} />
        </button>
      ) : null}
    </span>
  );
}
