import { notFound } from 'next/navigation';
import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale, getThemePreference } from '@/lib/prefs';
import { SIDEBAR_WIDTH } from '@/lib/sidebar';
import { SessionsMasterPane } from '@/components/sessions/master-pane';
import { SessionsSidebarFooter, SessionsSidebarNav } from '@/components/sessions/sidebar-nav';
import { ShellTopBar } from '@/components/shell-header';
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

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const TAB_KEYS: ReadingTab[] = ['transcript', 'note', 'mindmap', 'imgsummary', 'ask', 'share'];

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
  seekMs = null,
  highlight = null,
  requireExist = false,
}: {
  selectedId: string | null;
  q?: string;
  tab?: string;
  /** `?t=<ms>`: a citation link asks the player to land on that moment. */
  seekMs?: number | null;
  /** `?hl=<excerpt>`: a note citation marks the paragraph it came from. */
  highlight?: string | null;
  requireExist?: boolean;
}) {
  const dict = await getDictionary();

  // The merged sessions sidebar carries its own nav chrome (workspace
  // switcher, links, user menu), so it needs the shell payload here.
  const meResponse = await apiFetch('/api/auth/me');
  if (!meResponse?.ok) notFound();
  const shell = (await meResponse.json()) as {
    user: { displayName: string; email: string; isSystemAdmin: boolean };
    workspace: { id: string };
    workspaces: Array<{ id: string; name: string; kind: 'personal' | 'team'; role: string; memberCount: number }>;
  };
  const locale = await getLocale();
  const theme = await getThemePreference();
  const activeTab: ReadingTab = TAB_KEYS.includes(tab as ReadingTab) ? (tab as ReadingTab) : 'transcript';

  const dateFmt = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const [listResponse, effectiveResponse] = await Promise.all([
    apiFetch(`/api/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    apiFetch('/api/settings/effective'),
  ]);
  const sessions: SessionListItem[] = listResponse?.ok
    ? ((await listResponse.json()) as { sessions: SessionListItem[] }).sessions
    : [];
  // Quick capture in the master pane needs the provider up front (it disables
  // upload/recording when nothing can transcribe).
  const transcriptionProvider = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as {
        transcription: { provider: string; model: string } | null;
      }).transcription
    : null;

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
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (selectedId && !UUID_PATTERN.test(selectedId)) {
    // Deep links with garbage ids must not reach the API (it would only 500).
    notFound();
  }
  if (selectedId) {
    const detailResponse = await apiFetch(`/api/sessions/${selectedId}`);
    if (!detailResponse?.ok) {
      if (requireExist) {
        notFound();
      }
    } else {
      detail = (await detailResponse.json()) as SessionDetail;
      const [tagsResponse, allTagsResponse] = await Promise.all([
        apiFetch(`/api/sessions/${selectedId}/tags`),
        apiFetch('/api/tags'),
      ]);
      sessionTagIds = tagsResponse?.ok
        ? ((await tagsResponse.json()) as { tags: Array<{ id: string }> }).tags.map((tag) => tag.id)
        : [];
      allTags = allTagsResponse?.ok
        ? ((await allTagsResponse.json()) as { tags: Array<{ id: string; name: string }> }).tags
        : [];
      effective = { transcription: transcriptionProvider };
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
    <div className="flex-1 min-h-0 flex flex-col md:flex-row">
      {/* Narrow viewports show the panes exclusively: list without a
          selection, full-screen reading pane with one selected. At md+ the
          nav chrome and the session list share ONE merged sidebar column so
          the workspace never shows two side-by-side sidebars. */}
      {!detail ? <h1 className="sr-only">{dict.sessions.title}</h1> : null}
      {/* One merged sidebar column at md+, exactly as wide and laid out as the
          standalone rail: nav on top, session list in the middle, user menu at
          the bottom. Below md the panes take turns and this wrapper becomes a
          pass-through (contents) for the list. */}
      <div
        className="max-md:contents md:flex md:h-auto md:w-[var(--sb-w)] md:flex-none md:flex-col md:border-r md:border-border md:bg-surface"
        style={{ ['--sb-w' as string]: `${SIDEBAR_WIDTH.expanded}px` }}
        data-testid="sessions-sidebar"
      >
        <SessionsSidebarNav
          dict={dict}
          workspaces={shell.workspaces}
          activeWorkspaceId={shell.workspace.id}
        />
        <SessionsMasterPane
          hideOnMobile={!!detail}
          dict={dict}
          locale={locale}
          sessions={sessions}
          selectedId={detail ? selectedId : null}
          query={q}
          monthDurationLabel={formatHours(monthDurationMs, dict.home.kpiHours)}
          transcriptionProvider={transcriptionProvider}
          workspaces={shell.workspaces}
          currentWorkspaceId={shell.workspace.id}
        />
        <SessionsSidebarFooter dict={dict} locale={locale} user={shell.user} />
      </div>
      {/* The global control bar lives in this column so the merged sidebar
          keeps the full height of the rail (brand at the top, user menu at the
          bottom) instead of being pushed down by a full-width header. On
          narrow viewports the column is ordered above the list. */}
      <div
        // Positioning root for surfaces that take the whole content column
        // (the mind map's full-page layer) without covering the sidebar.
        className={`relative flex min-w-0 min-h-0 flex-col max-md:order-first ${
          detail ? 'flex-1' : 'max-md:flex-none md:flex-1'
        }`}
        data-testid="sessions-content"
      >
        <ShellTopBar dict={dict} locale={locale} theme={theme} />
        {detail ? (
          <SessionReadingPane
            // Selecting another session re-renders this pane in place: React
            // would keep every client component's state (title editor, tags,
            // note drafts, playhead) from the previous session. Keying by
            // session remounts the pane so the header always shows the
            // selected session.
            key={detail.session.id}
            dict={dict}
            detail={detail}
            allTags={allTags}
            sessionTagIds={sessionTagIds}
            effective={effective}
            tab={activeTab}
            buildHref={buildHref}
            dateFmt={dateFmt}
            locale={locale}
            backQuery={q}
            seekMs={seekMs}
            highlight={highlight}
          />
        ) : (
          <ReadingPaneEmpty dict={dict} />
        )}
      </div>
    </div>
  );
}

