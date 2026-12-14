'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { DataTable } from '@/components/ui/data-table';
import { Icon } from '@/components/Icon';
import { SelectCombobox } from '@/components/ui/select-combobox';

interface RequestLogDto {
  id: string;
  level: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  requestId: string;
  actorEmail: string | null;
  workspaceName: string | null;
  errorCode: string | null;
  message: string | null;
  createdAt: string;
}

interface FailureDto {
  id: string;
  stage: string;
  attemptNumber: number;
  provider: string;
  model: string;
  errorCode: string | null;
  errorSummary: string | null;
  finishedAt: string | null;
  voiceSessionId: string;
  sessionTitle: string;
  workspaceName: string | null;
}

interface WorkspaceOption {
  id: string;
  name: string;
}

type Mode = 'requests' | 'failures';

/**
 * Ops log viewer: the request log (what the API answered and how fast) and the
 * durable provider/stage failures, both as shadcn data tables with SQL-side
 * paging, sorting and filters. It shows IDs, paths and stable error codes only —
 * never bodies, credentials or note content.
 */
export function LogsPanel({ dict, locale }: { dict: Dictionary; locale: string }) {
  const [mode, setMode] = useState<Mode>('requests');
  const [requests, setRequests] = useState<RequestLogDto[]>([]);
  const [failures, setFailures] = useState<FailureDto[]>([]);
  const [errorCodes, setErrorCodes] = useState<string[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [path, setPath] = useState('');
  const [stage, setStage] = useState('');
  const [provider, setProvider] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const order = sorting[0]?.desc === false ? 'asc' : 'desc';

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page + 1), pageSize: String(pageSize), order });
      if (search) params.set('q', search);
      if (workspaceId) params.set('workspaceId', workspaceId);
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(to).toISOString());
      if (errorCode) params.set('errorCode', errorCode);
      if (mode === 'requests') {
        if (level) params.set('level', level);
        if (status) params.set('status', status);
        if (method) params.set('method', method);
        if (path) params.set('path', path);
      } else {
        if (stage) params.set('stage', stage);
        if (provider) params.set('provider', provider);
      }
      const endpoint = mode === 'requests' ? '/api/ops/logs' : '/api/ops/failures';
      const response = await apiFetch(`${endpoint}?${params.toString()}`, { signal });
      if (!response?.ok || signal.aborted) {
        setLoading(false);
        return;
      }

      if (mode === 'requests') {
        const payload = (await response.json()) as {
          logs: RequestLogDto[];
          total: number;
          errorCodes: string[];
          workspaces: WorkspaceOption[];
        };
        if (signal.aborted) return;
        setRequests(payload.logs);
        setTotal(payload.total);
        setErrorCodes(payload.errorCodes);
        setWorkspaces(payload.workspaces);
      } else {
        const payload = (await response.json()) as {
          failures: FailureDto[];
          total: number;
          errorCodes: string[];
          providers: string[];
        };
        if (signal.aborted) return;
        setFailures(payload.failures);
        setTotal(payload.total);
        setErrorCodes(payload.errorCodes);
        setProviders(payload.providers);
      }
      setLoading(false);
    },
    [errorCode, from, level, method, mode, order, page, pageSize, path, provider, search, stage, status, to, workspaceId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => setLoading(false));
    return () => controller.abort();
  }, [load]);

  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
        dateStyle: 'short',
        timeStyle: 'medium',
      }),
    [locale],
  );

  const labels = {
    pageInfo: dict.logs.pageInfo,
    pageSize: dict.logs.pageSize,
    prev: dict.logs.prev,
    next: dict.logs.next,
  };

  const levelBadge = (value: string) => {
    const tone = value === 'error' ? 'danger' : value === 'warn' ? 'warn' : 'muted';
    return (
      <span className={`ds-badge ds-badge-${tone} whitespace-nowrap uppercase`}>{value}</span>
    );
  };

  const requestColumns = useMemo<ColumnDef<RequestLogDto, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: dict.logs.time,
        enableSorting: true,
        cell: ({ row }) => (
          <span className="mono whitespace-nowrap">
            {dateFmt.format(Date.parse(row.original.createdAt))}
          </span>
        ),
      },
      {
        id: 'level',
        header: dict.logs.level,
        enableSorting: false,
        cell: ({ row }) => levelBadge(row.original.level),
      },
      {
        id: 'request',
        header: dict.logs.request,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block max-w-[20rem] min-w-0">
            <span className="mono block truncate text-[12px]">
              {row.original.method} {row.original.path}
            </span>
            <span className="block truncate text-[11px] text-fg-muted" title={row.original.requestId}>
              {row.original.errorCode ? `${row.original.errorCode} · ` : ''}
              {row.original.message ?? row.original.requestId}
            </span>
          </span>
        ),
      },
      {
        id: 'status',
        header: dict.logs.status,
        enableSorting: false,
        // Status and latency share a cell so the table fits without sideways
        // scrolling on a laptop; both are short, monospaced facts.
        cell: ({ row }) => (
          <span className="block whitespace-nowrap">
            <span
              className={`mono ${row.original.statusCode >= 500 ? 'text-[var(--danger)]' : row.original.statusCode >= 400 ? 'text-[var(--warning)]' : ''}`}
            >
              {row.original.statusCode}
            </span>
            <span className="mono block text-[11px] text-fg-muted">{row.original.durationMs} ms</span>
          </span>
        ),
      },
      {
        id: 'actor',
        header: dict.logs.actor,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.actorEmail ? (
            <span className="block max-w-[12rem] truncate text-[12px]">{row.original.actorEmail}</span>
          ) : (
            <span className="text-fg-muted">{dict.logs.anonymous}</span>
          ),
      },
      {
        id: 'workspace',
        header: dict.logs.workspace,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.workspaceName ? (
            <span className="block max-w-[12rem] truncate">{row.original.workspaceName}</span>
          ) : (
            <span className="text-fg-muted">{dict.logs.instanceScope}</span>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateFmt, dict.logs],
  );

  const failureColumns = useMemo<ColumnDef<FailureDto, unknown>[]>(
    () => [
      {
        id: 'time',
        accessorKey: 'finishedAt',
        header: dict.logs.time,
        enableSorting: true,
        cell: ({ row }) => (
          <span className="mono whitespace-nowrap">
            {row.original.finishedAt ? dateFmt.format(Date.parse(row.original.finishedAt)) : '—'}
          </span>
        ),
      },
      {
        id: 'stage',
        header: dict.logs.stage,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="ds-badge ds-badge-muted whitespace-nowrap">
            {(dict.logs.stages as Record<string, string>)[row.original.stage] ?? row.original.stage} · #
            {row.original.attemptNumber}
          </span>
        ),
      },
      {
        id: 'provider',
        header: dict.logs.provider,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block min-w-0">
            <span className="block truncate text-[12px]">{row.original.provider}</span>
            <span className="block truncate text-[11px] text-fg-muted">{row.original.model}</span>
          </span>
        ),
      },
      {
        id: 'error',
        header: dict.logs.error,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block max-w-[28rem] min-w-0">
            <span className="mono block truncate text-[12px] text-[var(--danger)]">
              {row.original.errorCode ?? '—'}
            </span>
            <span className="block truncate text-[11px] text-fg-muted" title={row.original.errorSummary ?? ''}>
              {row.original.errorSummary ?? ''}
            </span>
          </span>
        ),
      },
      {
        id: 'session',
        header: dict.logs.session,
        enableSorting: false,
        cell: ({ row }) => (
          <a
            className="text-link block max-w-[18rem] truncate"
            href={`/sessions?selected=${row.original.voiceSessionId}`}
          >
            {row.original.sessionTitle}
          </a>
        ),
      },
      {
        id: 'workspace',
        header: dict.logs.workspace,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.workspaceName ? (
            <span className="block max-w-[12rem] truncate">{row.original.workspaceName}</span>
          ) : (
            <span className="text-fg-muted">{dict.logs.instanceScope}</span>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateFmt, dict.logs],
  );

  const hasFilters =
    Boolean(search || errorCode || workspaceId || from || to) ||
    (mode === 'requests'
      ? Boolean(level || status || method || path)
      : Boolean(stage || provider));

  const resetFilters = () => {
    setQuery('');
    setLevel('');
    setStatus('');
    setMethod('');
    setPath('');
    setStage('');
    setProvider('');
    setErrorCode('');
    setWorkspaceId('');
    setFrom('');
    setTo('');
    setPage(0);
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    setErrorCode('');
    setPage(0);
    setSorting([]);
  };

  const toolbar = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="ds-seg" role="group" aria-label={dict.logs.source}>
          {(['requests', 'failures'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => changeMode(value)}
              data-testid={`logs-mode-${value}`}
            >
              {value === 'requests' ? dict.logs.requests : dict.logs.failures}
            </button>
          ))}
        </div>
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{dict.logs.searchPlaceholder}</span>
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50">
            <Icon name="search" size={14} />
          </span>
          <input
            className="ds-input ds-input-leading-icon"
            placeholder={dict.logs.searchPlaceholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            data-testid="logs-search"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {mode === 'requests' ? (
          <>
            <SelectCombobox
              className="ds-input-auto"
              value={level}
              onChange={(next) => {
                setLevel(next);
                setPage(0);
              }}
              ariaLabel={dict.logs.level}
              testId="logs-level-filter"
              options={[
                { value: '', label: dict.logs.allLevels },
                { value: 'info', label: 'info' },
                { value: 'warn', label: 'warn' },
                { value: 'error', label: 'error' },
              ]}
            />
            <SelectCombobox
              className="ds-input-auto"
              value={status}
              onChange={(next) => {
                setStatus(next);
                setPage(0);
              }}
              ariaLabel={dict.logs.status}
              testId="logs-status-filter"
              options={[
                { value: '', label: dict.logs.allStatuses },
                { value: '2xx', label: '2xx' },
                { value: '3xx', label: '3xx' },
                { value: '4xx', label: '4xx' },
                { value: '5xx', label: '5xx' },
              ]}
            />
            <SelectCombobox
              className="ds-input-auto"
              value={method}
              onChange={(next) => {
                setMethod(next);
                setPage(0);
              }}
              ariaLabel={dict.logs.method}
              testId="logs-method-filter"
              options={[
                { value: '', label: dict.logs.allMethods },
                { value: 'GET', label: 'GET' },
                { value: 'POST', label: 'POST' },
                { value: 'PUT', label: 'PUT' },
                { value: 'DELETE', label: 'DELETE' },
              ]}
            />
            <input
              className="ds-input ds-input-auto"
              placeholder={dict.logs.pathPlaceholder}
              value={path}
              onChange={(event) => {
                setPath(event.target.value);
                setPage(0);
              }}
              aria-label={dict.logs.path}
              data-testid="logs-path-filter"
            />
          </>
        ) : (
          <>
            <SelectCombobox
              className="ds-input-auto"
              value={stage}
              onChange={(next) => {
                setStage(next);
                setPage(0);
              }}
              ariaLabel={dict.logs.stage}
              testId="logs-stage-filter"
              options={[
                { value: '', label: dict.logs.allStages },
                { value: 'transcription', label: dict.logs.stages.transcription },
                { value: 'summary', label: dict.logs.stages.summary },
              ]}
            />
            <SelectCombobox
              className="ds-input-auto"
              value={provider}
              onChange={(next) => {
                setProvider(next);
                setPage(0);
              }}
              ariaLabel={dict.logs.provider}
              testId="logs-provider-filter"
              options={[
                { value: '', label: dict.logs.allProviders },
                ...providers.map((value) => ({ value, label: value })),
              ]}
            />
          </>
        )}
        <SelectCombobox
          className="ds-input-auto"
          value={errorCode}
          onChange={(next) => {
            setErrorCode(next);
            setPage(0);
          }}
          ariaLabel={dict.logs.error}
          testId="logs-error-filter"
          options={[
            { value: '', label: dict.logs.allErrors },
            ...errorCodes.map((value) => ({ value, label: value })),
          ]}
        />
        {mode === 'requests' ? (
          <SelectCombobox
            className="ds-input-auto"
            value={workspaceId}
            onChange={(next) => {
              setWorkspaceId(next);
              setPage(0);
            }}
            ariaLabel={dict.logs.workspace}
            testId="logs-workspace-filter"
            options={[
              { value: '', label: dict.logs.allWorkspaces },
              ...workspaces.map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
        ) : null}
        <label className="flex items-center gap-1 text-[11px] text-fg-muted">
          <span>{dict.logs.from}</span>
          <input
            className="ds-input ds-input-auto"
            type="datetime-local"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
              setPage(0);
            }}
            data-testid="logs-from-filter"
          />
        </label>
        <label className="flex items-center gap-1 text-[11px] text-fg-muted">
          <span>{dict.logs.to}</span>
          <input
            className="ds-input ds-input-auto"
            type="datetime-local"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setPage(0);
            }}
            data-testid="logs-to-filter"
          />
        </label>
        {hasFilters ? (
          <button
            type="button"
            className="ds-btn ds-btn-ghost ds-btn-sm"
            onClick={resetFilters}
            data-testid="logs-clear"
          >
            {dict.logs.clearFilters}
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <section className="content-panel" aria-labelledby="logs-title" data-testid="logs-panel">
      <h2 id="logs-title" className="section-title">
        {dict.logs.title}
      </h2>
      <p className="page-description">{dict.logs.hint}</p>
      {mode === 'requests' ? (
        <DataTable
          className="mt-3"
          columns={requestColumns}
          data={requests}
          rowCount={total}
          pageIndex={page}
          pageSize={pageSize}
          sorting={sorting}
          onSortingChange={setSorting}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          emptyLabel={dict.logs.emptyRequests}
          labels={labels}
          toolbar={toolbar}
        />
      ) : (
        <DataTable
          className="mt-3"
          columns={failureColumns}
          data={failures}
          rowCount={total}
          pageIndex={page}
          pageSize={pageSize}
          sorting={sorting}
          onSortingChange={setSorting}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          emptyLabel={dict.logs.emptyFailures}
          labels={labels}
          toolbar={toolbar}
        />
      )}
    </section>
  );
}
