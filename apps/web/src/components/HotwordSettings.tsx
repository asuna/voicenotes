'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';

/**
 * Workspace transcription hotwords (terms/jargon biased into transcription
 * providers via vocabulary prompting). Members see a read-only view;
 * admins/owners edit.
 *
 * The list belongs to one workspace, so the settings page renders this with the
 * active workspace's terms and remounts it (key={workspaceId}) on a workspace
 * switch — loading it here on mount instead left a switched workspace showing
 * the previous workspace's terms and would have saved them into the new one.
 */
export function HotwordSettings({
  dict,
  workspaceId,
  initialHotwords,
  canManage,
}: {
  dict: Dictionary;
  workspaceId: string;
  initialHotwords: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [hotwords, setHotwords] = useState(initialHotwords);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // A refresh (save, workspace switch) re-renders the server page with the
  // stored, normalized list; keep the textarea in step with it.
  useEffect(() => {
    setHotwords(initialHotwords);
  }, [initialHotwords, workspaceId]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await apiFetch('/api/workspace/hotwords', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hotwords }),
      });
      setNotice(response.ok ? dict.hotwords.saved : dict.workspaces.actionFailed);
      if (response.ok) router.refresh();
    } catch {
      setNotice(dict.workspaces.actionFailed);
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="content-panel"
      aria-labelledby="hotwords-title"
      data-testid="hotwords-panel"
      data-workspace-id={workspaceId}
    >
      <h2 id="hotwords-title" className="section-title">{dict.hotwords.title}</h2>
      <p className="page-description">{dict.hotwords.hint}</p>
      <form className="mt-3 flex flex-col gap-2" onSubmit={save}>
        <textarea
          className="ds-input text-sm"
          style={{ minHeight: 140, fontFamily: 'inherit' }}
          value={hotwords}
          readOnly={!canManage}
          maxLength={4000}
          placeholder={dict.hotwords.placeholder}
          aria-label={dict.hotwords.title}
          onChange={(event) => setHotwords(event.target.value)}
          data-testid="hotwords-input"
        />
        {canManage ? (
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="ds-btn ds-btn-primary ds-btn-sm"
              disabled={pending}
              data-testid="hotwords-save"
            >
              {pending ? dict.hotwords.saving : dict.hotwords.save}
            </button>
            {notice ? (
              <span className="text-xs text-fg-muted" role="status" data-testid="hotwords-notice">
                {notice}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-fg-muted m-0">{dict.hotwords.readOnlyHint}</p>
        )}
      </form>
    </section>
  );
}
