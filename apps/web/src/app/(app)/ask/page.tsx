import { apiFetch } from '@/lib/api-server';
import { getDictionary } from '@/lib/prefs';
import { AskChat } from '@/components/AskChat';
import { Icon } from '@/components/Icon';

export const metadata = { title: 'Ask AI' };

/**
 * Workspace Ask AI: the whole workspace acts as the knowledge base. Retrieval
 * is chosen in Settings (keyword by default, vector with an embedding
 * provider); answers always come back with numbered session sources.
 */
export default async function AskPage() {
  const dict = await getDictionary();
  const [askResponse, effectiveResponse] = await Promise.all([
    apiFetch('/api/workspace/ask-settings'),
    apiFetch('/api/settings/effective'),
  ]);
  const retrievalMode =
    askResponse?.ok && ((await askResponse.json()) as { retrievalMode?: string }).retrievalMode === 'vector'
      ? 'vector'
      : 'keyword';
  const embeddingConfigured = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as { embedding: unknown }).embedding !== null
    : false;

  return (
    <div className="flex flex-1 min-h-0 flex-col px-4 py-5 sm:px-6" data-testid="ask-page">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 flex items-center gap-2 text-xl font-semibold">
            <Icon name="sparkles" size={20} />
            {dict.ask.workspaceTitle}
          </h1>
          <p className="field-hint mt-1 mb-0">{dict.ask.workspaceHint}</p>
        </div>
        <span className="flex-none rounded-full border border-border px-2.5 py-1 text-[11px] text-fg-muted">
          {retrievalMode === 'vector' ? dict.settings.ask.vector : dict.settings.ask.keyword}
        </span>
      </div>
      {retrievalMode === 'vector' && !embeddingConfigured ? (
        <div className="error-banner mb-3" role="status" data-testid="ask-embedding-hint">
          {dict.settings.ask.embeddingMissing}{' '}
          <a href="/settings?tab=providers">{dict.nav.settings}</a>
        </div>
      ) : null}
      <AskChat dict={dict} endpoint="/api/ask" scope="workspace" />
    </div>
  );
}
