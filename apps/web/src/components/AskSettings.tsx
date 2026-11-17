'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { SelectCombobox } from '@/components/ui/select-combobox';
import type { Dictionary } from '@/lib/i18n';

type RetrievalMode = 'keyword' | 'vector';

/**
 * Workspace Ask AI retrieval mode. Keyword is the default and needs nothing
 * extra; vector uses the embeddings provider plus the pgvector index. Owners
 * and admins edit; members see the current choice read-only.
 */
export function AskSettings({
  dict,
  workspaceId,
  initialMode,
  embeddingConfigured,
  canManage,
}: {
  dict: Dictionary;
  workspaceId: string;
  initialMode: RetrievalMode;
  embeddingConfigured: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<RetrievalMode>(initialMode);
  const [pending, setPending] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, workspaceId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending || !canManage) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await apiFetch('/api/workspace/ask-settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ retrievalMode: mode }),
      });
      setNotice(response.ok ? dict.settings.ask.saved : dict.workspaces.actionFailed);
      if (response.ok) router.refresh();
    } catch {
      setNotice(dict.workspaces.actionFailed);
    } finally {
      setPending(false);
    }
  }

  async function reindex() {
    if (reindexing || !canManage) return;
    setReindexing(true);
    setNotice(null);
    try {
      const response = await apiFetch('/api/workspace/ask-reindex', { method: 'POST' });
      setNotice(response.ok ? dict.settings.ask.reindexed : dict.workspaces.actionFailed);
    } catch {
      setNotice(dict.workspaces.actionFailed);
    } finally {
      setReindexing(false);
    }
  }

  return (
    <section
      className="content-panel"
      aria-labelledby="ask-settings-title"
      data-testid="ask-settings-panel"
      data-workspace-id={workspaceId}
    >
      <h2 id="ask-settings-title" className="section-title">
        {dict.settings.ask.title}
      </h2>
      <p className="page-description">{dict.settings.ask.description}</p>
      <form className="mt-3" onSubmit={save}>
        <div className="field" style={{ maxWidth: 440 }}>
          <label htmlFor="ask-retrieval-mode">{dict.settings.ask.mode}</label>
          <SelectCombobox
            id="ask-retrieval-mode"
            value={mode}
            onChange={(next) => setMode(next === 'vector' ? 'vector' : 'keyword')}
            ariaLabel={dict.settings.ask.mode}
            testId="ask-retrieval-mode"
            searchable={false}
            disabled={!canManage}
            options={[
              { value: 'keyword', label: dict.settings.ask.keyword },
              { value: 'vector', label: dict.settings.ask.vector },
            ]}
          />
          <p className="field-hint">
            {mode === 'vector' ? dict.settings.ask.vectorHint : dict.settings.ask.keywordHint}
          </p>
          {mode === 'vector' && !embeddingConfigured ? (
            <p className="field-hint" role="status" data-testid="ask-embedding-missing">
              {dict.settings.ask.embeddingMissing}
            </p>
          ) : null}
        </div>
        {canManage ? (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="submit"
              className="ds-btn ds-btn-primary ds-btn-sm"
              disabled={pending}
              data-testid="ask-settings-save"
            >
              {pending ? dict.settings.ask.saving : dict.settings.ask.save}
            </button>
            <button
              type="button"
              className="ds-btn ds-btn-outline ds-btn-sm"
              disabled={reindexing}
              onClick={() => void reindex()}
              data-testid="ask-settings-reindex"
            >
              {reindexing ? dict.settings.ask.reindexing : dict.settings.ask.reindex}
            </button>
            {notice ? (
              <span className="text-xs text-fg-muted" role="status" data-testid="ask-settings-notice">
                {notice}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="field-hint mt-2">{dict.settings.ask.adminOnly}</p>
        )}
      </form>
    </section>
  );
}
