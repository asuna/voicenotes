import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { UploadForm } from '@/components/UploadForm';
import { Recorder } from '@/components/Recorder';
import { RecorderCard } from '@/components/RecorderCard';
import { RecentSessionsTable } from '@/components/RecentSessionsTable';
import { Icon } from '@/components/Icon';
import { Progress } from '@/components/ui/progress';
import { StatusBadge, Badge } from '@/components/ui/badge';

export const metadata = { title: 'Home' };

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

interface ShareDto {
  id: string;
  voiceSessionId: string;
  sessionTitle: string;
  hasPassword: boolean;
  accessCount: number;
  createdAt: string;
  expiresAt: string | null;
}

const LIVE_STATUSES = ['transcribing', 'generating_note', 'queued_transcription', 'queued_note'];
const DAY_MS = 24 * 60 * 60 * 1000;

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function formatHours(ms: number, hoursUnit: string): string {
  const hours = Math.round((ms / 3_600_000) * 10) / 10;
  return `${hours} ${hoursUnit}`;
}

function trendBadge(delta: number): { text: string; tone: 'accent' | 'muted' } | null {
  if (delta === 0) return null;
  return {
    text: delta > 0 ? `+${delta}` : String(delta),
    tone: delta > 0 ? 'accent' : 'muted',
  };
}

/**
 * Workspace home dashboard: KPI strip with month-over-month trends, compact
 * capture row (drag-&-drop upload + collapsible recorder), a recent sessions
 * table with bulk selection and a live right rail (in-progress / recent
 * shares). No todos — that domain was removed.
 */
export default async function HomePage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const [effectiveResponse, sessionsResponse, sharesResponse, meResponse] = await Promise.all([
    apiFetch('/api/settings/effective'),
    apiFetch('/api/sessions'),
    apiFetch('/api/shares'),
    apiFetch('/api/auth/me'),
  ]);
  const effective = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as {
        transcription: { provider: string; model: string } | null;
      })
    : { transcription: null };
  const sessions: SessionListItem[] = sessionsResponse?.ok
    ? ((await sessionsResponse.json()) as { sessions: SessionListItem[] }).sessions
    : [];
  const shares: ShareDto[] = sharesResponse?.ok
    ? ((await sharesResponse.json()) as { shares: ShareDto[] }).shares
    : [];

  const me = meResponse?.ok
    ? ((await meResponse.json()) as {
        workspace: { id: string };
        workspaces: Array<{ id: string; name: string; kind: string }>;
      })
    : null;

  const now = Date.now();
  const nowDate = new Date(now);
  const live = sessions.filter((session) => LIVE_STATUSES.includes(session.status));

  // Month-over-month trends (calendar months; the 200-row list is the bound).
  const monthStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  const prevMonthStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1).getTime();
  const thisMonth = sessions.filter((s) => Date.parse(s.createdAt) >= monthStart);
  const prevMonth = sessions.filter((s) => {
    const t = Date.parse(s.createdAt);
    return t >= prevMonthStart && t < monthStart;
  });
  const durationMsOf = (list: SessionListItem[]) =>
    list.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
  const sessionTrend = trendBadge(thisMonth.length - prevMonth.length);
  const durationDeltaMin = Math.round(
    (durationMsOf(thisMonth) - durationMsOf(prevMonth)) / 60_000,
  );
  const durationTrend = trendBadge(durationDeltaMin);

  // Shares: active = not expired; badge shows cumulative view count.
  const activeShares = shares.filter(
    (share) => share.expiresAt === null || Date.parse(share.expiresAt) > now,
  );
  const totalShareViews = shares.reduce((sum, share) => sum + share.accessCount, 0);

  const kpis = [
    {
      label: dict.home.kpiSessions,
      value: String(thisMonth.length),
      badge: sessionTrend,
      hint: dict.home.vsLastMonth,
    },
    {
      label: dict.home.kpiDuration,
      value: formatHours(durationMsOf(thisMonth), dict.home.kpiHours),
      badge: durationTrend,
      hint: dict.home.vsLastMonth,
    },
    {
      label: dict.home.kpiShares,
      value: String(activeShares.length),
      badge: { text: fill(dict.home.shareViews, { views: totalShareViews }), tone: 'accent' as const },
      hint: dict.home.kpiSharesHint,
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="ds-page-enter">
        <h1 className="sr-only">{dict.home.title}</h1>
        {/* KPI strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-5" data-testid="home-kpis">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="ds-card ds-kpi ds-lift p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-muted">{kpi.label}</span>
                {kpi.badge ? <Badge tone={kpi.badge.tone}>{kpi.badge.text}</Badge> : null}
              </div>
              <div className="text-[1.65rem] font-bold mt-1 leading-tight tracking-tight">{kpi.value}</div>
              <div className="text-xs mt-0.5 text-fg-muted">{kpi.hint}</div>
            </div>
          ))}
        </div>


        {/* Recent sessions + live rail (side-by-side on xl) */}
        <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_minmax(0,330px)]">
        <div className="min-w-0">
          {/* Capture row (prototype: capture sits inside the left column,
              with the live rail starting at the same height on xl) */}
          {/* One shrinkable column until lg: an implicit auto track sizes to the
              cards' max-content and overflows narrow viewports. */}
          <div className="grid gap-4 mb-5 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div data-testid="home-upload">
              <UploadForm dict={dict} effectiveTranscription={effective.transcription} compact />
            </div>
            <RecorderCard dict={dict}>
              <Recorder dict={dict} effectiveTranscription={effective.transcription} compact />
            </RecorderCard>
          </div>
        <div className="flex items-center gap-3 mb-2.5">
          <h2 className="text-sm font-semibold m-0">{dict.home.recent}</h2>
          <a className="ds-btn ds-btn-ghost ds-btn-sm ml-auto" href="/sessions">
            {fill(dict.home.viewAll, { n: sessions.length })}
            <Icon name="forward" size={13} />
          </a>
        </div>

        {sessions.length === 0 ? (
          <div className="ds-card p-8">
            <p className="empty-state m-0">
              <Icon name="recording" size={30} />
              {dict.home.empty}
            </p>
          </div>
        ) : (
          <RecentSessionsTable
            dict={dict}
            locale={locale}
            sessions={sessions}
            workspaces={me?.workspaces ?? []}
            currentWorkspaceId={me?.workspace.id ?? ''}
          />
        )}

          </div>
        {/* Live rail */}
        <div className="space-y-4 min-w-0">
          <div className="ds-card home-strip-card p-4" data-testid="rail-live">
            <div className="flex items-center gap-2 mb-3">
              <Icon name="waveform" size={15} />
              <span className="font-semibold text-sm">{dict.home.railLive}</span>
              <Badge tone={live.length > 0 ? 'live' : 'muted'} className="ml-auto">
                {live.length > 0 ? (
                  <>
                    <span className="ds-dot" aria-hidden="true" />
                    {fill(dict.home.railTasks, { count: live.length })}
                  </>
                ) : (
                  dict.home.railLiveEmpty
                )}
              </Badge>
            </div>
            <div className="space-y-1">
              {live.length === 0 ? (
                <p className="text-xs m-0 text-fg-muted">{dict.home.railLiveEmpty}</p>
              ) : (
                live.slice(0, 4).map((session) => (
                  <a key={session.id} className="ds-list-card" href={sessionHref(session.id)} title={session.title}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold truncate flex-1">{session.title}</span>
                        <StatusBadge status={session.status} dict={dict} />
                      </div>
                      <Progress className="mt-2" />
                    </div>
                  </a>
                ))
              )}
            </div>
          </div>

          <div className="ds-card p-4" data-testid="rail-shares">
            <div className="flex items-center gap-2 mb-3">
              <Icon name="share" size={15} />
              <span className="font-semibold text-sm">{dict.home.railShares}</span>
              <Badge tone="muted" className="ml-auto">
                {fill(dict.home.shareViews, { views: shares.reduce((sum, share) => sum + share.accessCount, 0) })}
              </Badge>
            </div>
            <div className="space-y-0.5">
              {shares.length === 0 ? (
                <p className="text-xs m-0 text-fg-muted">—</p>
              ) : (
                shares.slice(0, 3).map((share) => {
                  const days = share.expiresAt
                    ? Math.max(0, Math.ceil((Date.parse(share.expiresAt) - now) / DAY_MS))
                    : null;
                  return (
                    <a
                      key={share.id}
                      className="ds-list-card"
                      href={sessionHref(share.voiceSessionId, 'share')}
                      title={share.sessionTitle}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold truncate flex-1">{share.sessionTitle}</span>
                          <span className="opacity-50 flex-none">
                            <Icon name="external" size={13} />
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 text-[11px] text-fg-muted">
                          <span className="mono">/{share.id.slice(0, 9)}</span>
                          <span aria-hidden="true">·</span>
                          {fill(dict.home.shareViews, { views: share.accessCount })}
                          {days !== null ? (
                            <>
                              <span aria-hidden="true">·</span>
                              {fill(dict.home.shareExpiresIn, { days })}
                            </>
                          ) : null}
                        </div>
                      </div>
                    </a>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

function sessionHref(id: string, tab?: string): string {
  return tab ? `/sessions?selected=${id}&tab=${tab}` : `/sessions?selected=${id}`;
}
