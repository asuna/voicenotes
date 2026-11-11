import { notFound } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import { SessionsMasterPane } from '@/components/sessions/master-pane';
import {
  SessionReadingPane,
  ReadingPaneEmpty,
  type SessionDetail,
  type ReadingTab,
} from '@/components/sessions/reading-pane';

interface SessionListItem {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  mediaFormat: string;
  sizeBytes: number;
  status: string;
  speakers: string[];
  tags: string[];
}

interface ActionItemDto {
  id: string;
  completed: boolean;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const TAB_KEYS: ReadingTab[] = ['transcript', 'note', 'todos', 'share'];

function formatHours(ms: number, hoursUnit: string): string {
  const hours = Math.round((ms / 3_600_000) * 10) / 10;
  return `${hours} ${hoursUnit}`;
}

/**
 * The sessions workspace (master-detail) shared by /sessions (optional
 * selection) and /sessions/[id] (deep link; unknown ids 404). The reading
 * pane is server-rendered per ?selected=&tab= so every tab is a real URL.
 */
export async function SessionsWorkspace({
  selectedId,
  q = '',
  tab = 'transcript',
  requireExist = false,
}: {
  selectedId: string | null;
  q?: string;
  tab?: string;
  requireExist?: boolean;
}) {
  const dict = await getDictionary();
  const locale = await getLocale();
  const activeTab: ReadingTab = TAB_KEYS.includes(tab as ReadingTab) ? (tab as ReadingTab) : 'transcript';

  const dateFmt = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const [listResponse, todosResponse] = await Promise.all([
    apiFetch(`/api/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    apiFetch('/api/action-items'),
  ]);
  const sessions: SessionListItem[] = listResponse?.ok
    ? ((await listResponse.json()) as { sessions: SessionListItem[] }).sessions
    : [];
  const todos: ActionItemDto[] = todosResponse?.ok
    ? ((await todosResponse.json()) as { items: ActionItemDto[] }).items ?? []
    : [];
  const openTodoCount = todos.filter((item) => !item.completed).length;

  const now = Date.now();
  const monthDurationMs = sessions
    .filter((session) => now - Date.parse(session.createdAt) <= THIRTY_DAYS_MS)
    .reduce((sum, session) => sum + (session.durationMs ?? 0), 0);

  // Selected voice session detail (server-rendered reading pane).
  let detail: SessionDetail | null = null;
  let allTags: Array<{ id: string; name: string }> = [];
  let sessionTagIds: string[] = [];
  let effective: { transcription: { provider: string; model: string } | null } = {
    transcription: null,
  };
  if (selectedId) {
    const detailResponse = await apiFetch(`/api/sessions/${selectedId}`);
    if (!detailResponse?.ok) {
      if (requireExist) {
        notFound();
      }
    } else {
      detail = (await detailResponse.json()) as SessionDetail;
      const [tagsResponse, allTagsResponse, effectiveResponse] = await Promise.all([
        apiFetch(`/api/sessions/${selectedId}/tags`),
        apiFetch('/api/tags'),
        apiFetch('/api/settings/effective'),
      ]);
      sessionTagIds = tagsResponse?.ok
        ? ((await tagsResponse.json()) as { tags: Array<{ id: string }> }).tags.map((tag) => tag.id)
        : [];
      allTags = allTagsResponse?.ok
        ? ((await allTagsResponse.json()) as { tags: Array<{ id: string; name: string }> }).tags
        : [];
      effective = effectiveResponse?.ok
        ? ((await effectiveResponse.json()) as {
            transcription: { provider: string; model: string } | null;
          })
        : { transcription: null };
    }
  }

  const buildHref = (nextTab: ReadingTab) => {
    const search = new URLSearchParams();
    if (q) search.set('q', q);
    if (selectedId) search.set('selected', selectedId);
    search.set('tab', nextTab);
    return `/sessions?${search.toString()}`;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
      {/* Narrow viewports show the panes exclusively: list without a
          selection, full-screen reading pane with one selected. */}
      {!detail ? <h1 className="sr-only">{dict.sessions.title}</h1> : null}
      <SessionsMasterPane
        hideOnMobile={!!detail}
        dict={dict}
        locale={locale}
        theme={await getThemePreference()}
        sessions={sessions}
        selectedId={detail ? selectedId : null}
        query={q}
        monthDurationLabel={formatHours(monthDurationMs, dict.home.kpiHours)}
        openTodoCount={openTodoCount}
      />
      {detail ? (
        <SessionReadingPane
          dict={dict}
          detail={detail}
          allTags={allTags}
          sessionTagIds={sessionTagIds}
          effective={effective}
          tab={activeTab}
          buildHref={buildHref}
          dateFmt={dateFmt}
          backQuery={q}
        />
      ) : (
        <ReadingPaneEmpty dict={dict} />
      )}
    </div>
  );
}

