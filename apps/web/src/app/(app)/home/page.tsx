import { apiFetch } from '@/lib/api-server';
import { getDictionary, getLocale } from '@/lib/prefs';
import { UploadForm } from '@/components/UploadForm';
import { Recorder } from '@/components/Recorder';
import { Icon } from '@/components/Icon';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { AvatarStack } from '@/components/ui/avatar-stack';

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

interface ActionItemDto {
  id: string;
  voiceSessionId: string;
  text: string;
  dueDate: string;
  completed: boolean;
  assigneeName: string | null;
  sessionTitle: string;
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

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE_STATUSES = ['transcribing', 'generating_note', 'queued_transcription', 'queued_note'];

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function formatHours(ms: number, hoursUnit: string): string {
  const hours = Math.round((ms / 3_600_000) * 10) / 10;
  return `${hours} ${hoursUnit}`;
  return `${hours} ${hoursUnit}`;
}

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Workspace home: KPI strip, capture bar (upload + recorder), recent sessions
 * table with speaker avatars, and a live right rail (in-progress / todo
 * digest / recent shares). ≥1280px renders two columns; below, the rail
 * stacks under the main column.
 */
export default async function HomePage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const dateFmt = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const [effectiveResponse, sessionsResponse, todosResponse, sharesResponse] = await Promise.all([
    apiFetch('/api/settings/effective'),
    apiFetch('/api/sessions'),
    apiFetch('/api/action-items'),
    apiFetch('/api/shares'),
  ]);
  const effective = effectiveResponse?.ok
    ? ((await effectiveResponse.json()) as {
        transcription: { provider: string; model: string } | null;
      })
    : { transcription: null };
  const sessions: SessionListItem[] = sessionsResponse?.ok
    ? ((await sessionsResponse.json()) as { sessions: SessionListItem[] }).sessions
    : [];
  const todos: ActionItemDto[] = todosResponse?.ok
    ? ((await todosResponse.json()) as { items: ActionItemDto[] }).items ?? []
    : [];
  const shares: ShareDto[] = sharesResponse?.ok
    ? ((await sharesResponse.json()) as { shares: ShareDto[] }).shares
    : [];

  const now = Date.now();
  const recent = sessions.filter((session) => now - Date.parse(session.createdAt) <= THIRTY_DAYS_MS);
  const monthDurationMs = recent.reduce((sum, session) => sum + (session.durationMs ?? 0), 0);
  const openTodos = todos.filter((item) => !item.completed);
  const doneTodos = todos.length - openTodos.length;
  const live = sessions.filter((session) => LIVE_STATUSES.includes(session.status));
  const railTodos = [...openTodos, ...todos.filter((item) => item.completed)].slice(0, 4);

  const kpis = [
    { label: dict.home.kpiSessions, value: String(recent.length), hint: dict.home.kpiSessionsHint },
    {
      label: dict.home.kpiDuration,
      value: formatHours(monthDurationMs, dict.home.kpiHours),
      hint: dict.home.kpiDurationHint,
    },
    {
      label: dict.home.kpiTodos,
      value: String(openTodos.length),
      hint: fill(dict.home.railTodosBadge, { open: openTodos.length, done: doneTodos }),
    },
    { label: dict.home.kpiShares, value: String(shares.length), hint: dict.home.kpiSharesHint },
  ];

  const sessionHref = (id: string, tab?: string) =>
    tab ? `/sessions?selected=${id}&tab=${tab}` : `/sessions?selected=${id}`;

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="ds-page-enter">
        <h1 className="sr-only">{dict.home.title}</h1>
        {/* KPI strip */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-5" data-testid="home-kpis">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="ds-card ds-lift p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-fg-muted">{kpi.label}</span>
              </div>
              <div className="text-[1.65rem] font-bold mt-1 leading-tight tracking-tight">{kpi.value}</div>
              <div className="text-xs mt-0.5 text-fg-muted">{kpi.hint}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_minmax(0,330px)]">
          {/* Main column */}
          <div className="min-w-0">
            <div className="grid gap-4 mb-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="ds-card p-4" data-testid="home-upload">
                <UploadForm dict={dict} effectiveTranscription={effective.transcription} />
              </div>
              <div className="ds-card p-4" data-testid="home-recorder">
                <Recorder dict={dict} effectiveTranscription={effective.transcription} />
              </div>
            </div>

            <div className="flex items-center gap-3 mb-2.5">
              <h2 className="text-sm font-semibold m-0">{dict.home.recent}</h2>
              <a className="ds-btn ds-btn-ghost ds-btn-sm ml-auto" href="/sessions">
                {dict.sessions.title} · {sessions.length}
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
              <div className="ds-card overflow-hidden" data-testid="recent-sessions">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>{dict.sessions.title}</th>
                      <th className="hidden lg:table-cell" style={{ width: 110 }}>
                        {dict.sessions.speakers}
                      </th>
                      <th style={{ width: 118 }}>{dict.sessions.status}</th>
                      <th style={{ width: 80 }}>{dict.sessions.duration}</th>
                      <th className="hidden xl:table-cell" style={{ width: 120 }}>
                        {dict.sessions.createdAt}
                      </th>
                      <th style={{ width: 56 }}>
                        <span className="sr-only">{dict.sessions.quickShare}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.slice(0, 6).map((session) => (
                      <tr key={session.id}>
                        <td>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              aria-hidden="true"
                              className="flex-none flex items-center justify-center rounded-lg bg-accent-soft text-accent"
                              style={{ width: 30, height: 30 }}
                            >
                              <Icon name="recording" size={15} />
                            </span>
                            <div className="min-w-0">
                              <a
                                className="ds-row-link block truncate"
                                href={sessionHref(session.id)}
                                title={session.title}
                                data-testid="session-link"
                              >
                                {session.title}
                              </a>
                              {session.tags.length > 0 ? (
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  {session.tags.map((tag) => (
                                    <Badge key={tag} tone="muted">
                                      {tag}
                                    </Badge>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="hidden lg:table-cell">
                          <AvatarStack names={session.speakers} />
                        </td>
                        <td>
                          <StatusBadge status={session.status} dict={dict} />
                        </td>
                        <td className="mono">{formatClock(session.durationMs)}</td>
                        <td className="hidden xl:table-cell text-fg-muted" style={{ fontSize: '0.8rem' }}>
                          {dateFmt.format(Date.parse(session.createdAt))}
                        </td>
                        <td>
                          <div className="flex justify-end gap-1">
                            <a
                              className="ds-btn ds-btn-ghost ds-btn-sm ds-btn-icon"
                              href={sessionHref(session.id, 'share')}
                              title={dict.sessions.quickShare}
                              aria-label={`${dict.sessions.quickShare}: ${session.title}`}
                            >
                              <Icon name="share" size={14} />
                            </a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          {/* Live rail: in-progress / todo digest / recent shares */}
          <div className="space-y-4 min-w-0">
            <div className="ds-card p-4" data-testid="rail-live">
              <div className="flex items-center gap-2 mb-3">
                <Icon name="recording" size={15} />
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
                      </div>
                    </a>
                  ))
                )}
              </div>
            </div>

            <div className="ds-card p-4" data-testid="rail-todos">
              <div className="flex items-center gap-2 mb-3">
                <Icon name="note" size={15} />
                <span className="font-semibold text-sm">{dict.home.railTodos}</span>
                <Badge tone="accent" className="ml-auto">
                  {fill(dict.home.railTodosBadge, { open: openTodos.length, done: doneTodos })}
                </Badge>
              </div>
              <div className="space-y-0.5">
                {railTodos.length === 0 ? (
                  <p className="text-xs m-0 text-fg-muted">{dict.todos.empty}</p>
                ) : (
                  railTodos.map((item) => (
                    <a
                      key={item.id}
                      className="ds-list-card items-start"
                      href={sessionHref(item.voiceSessionId, 'todos')}
                      title={item.sessionTitle}
                    >
                      <span
                        aria-hidden="true"
                        className="ds-todo-box"
                        style={item.completed ? { background: 'var(--accent)', borderColor: 'var(--accent)' } : undefined}
                      >
                        {item.completed ? <Icon name="check" size={12} /> : null}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={`text-[13px] leading-snug ${item.completed ? 'line-through opacity-60' : ''}`}>
                          {item.text}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-fg-muted">
                          {item.assigneeName ? (
                            <>
                              <span className="ds-spk ds-spk-0">{item.assigneeName}</span>
                              <span>·</span>
                            </>
                          ) : null}
                          <span className="truncate">{item.sessionTitle}</span>
                        </div>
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
                              <Icon name="forward" size={13} />
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 text-[11px] text-fg-muted">
                            <span className="mono">/s/{share.id.slice(0, 8)}</span>
                            <span>·</span>
                            <span>{fill(dict.home.shareViews, { views: share.accessCount })}</span>
                            {days != null ? (
                              <>
                                <span>·</span>
                                <span>{fill(dict.home.shareExpiresIn, { expires: days })}</span>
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
    </div>
  );
}
