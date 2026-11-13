'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { DataTable } from '@/components/ui/data-table';
import { Icon } from '@/components/Icon';

export interface AuditEventDto {
  id: string;
  action: string;
  resourceKind: string;
  resourceId: string;
  summary: string;
  createdAt: string;
  workspaceId: string | null;
  workspaceName: string | null;
  actorUserId: string | null;
  actorEmail: string | null;
  actorName: string | null;
}

interface AuditResponse {
  events: AuditEventDto[];
  total: number;
  page: number;
  pageSize: number;
  actions: string[];
}

/**
 * System-administrator audit trail as a shadcn data table. Paging, sorting and
 * filtering run on the server (the log is append-only and unbounded), and the
 * table only shows IDs plus the recorded safe summary — never note or
 * transcript content.
 */
export function AuditLog({ dict, locale }: { dict: Dictionary; locale: string }) {
  const [events, setEvents] = useState<AuditEventDto[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [action, setAction] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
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
      if (action) params.set('action', action);
      if (search) params.set('q', search);
      const response = await apiFetch(`/api/ops/audit-events?${params.toString()}`, { signal });
      if (!response?.ok || signal.aborted) return;
      const payload = (await response.json()) as AuditResponse;
      if (signal.aborted) return;
      setEvents(payload.events);
      setTotal(payload.total);
      setActions(payload.actions);
      setLoading(false);
    },
    [action, order, page, pageSize, search],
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
  const actionLabel = useCallback(
    (value: string) => dict.audit.actions[value] ?? value,
    [dict.audit.actions],
  );

  const columns = useMemo<ColumnDef<AuditEventDto, unknown>[]>(
    () => [
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: dict.audit.time,
        enableSorting: true,
        cell: ({ row }) => (
          <span className="mono whitespace-nowrap">{dateFmt.format(Date.parse(row.original.createdAt))}</span>
        ),
      },
      {
        id: 'action',
        accessorKey: 'action',
        header: dict.audit.action,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="ds-badge ds-badge-muted whitespace-nowrap" title={row.original.action}>
            {actionLabel(row.original.action)}
          </span>
        ),
      },
      {
        id: 'actor',
        header: dict.audit.actor,
        enableSorting: false,
        cell: ({ row }) => {
          const { actorName, actorEmail } = row.original;
          if (!actorName && !actorEmail) {
            return <span className="text-fg-muted">{dict.audit.unknownActor}</span>;
          }
          return (
            <span className="block min-w-0">
              <span className="block truncate text-[13px]">{actorName ?? actorEmail}</span>
              {actorName && actorEmail ? (
                <span className="block truncate text-[11px] text-fg-muted">{actorEmail}</span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'workspace',
        header: dict.audit.workspace,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.workspaceName ? (
            <span className="truncate">{row.original.workspaceName}</span>
          ) : (
            <span className="text-fg-muted">{dict.audit.instanceScope}</span>
          ),
      },
      {
        id: 'summary',
        header: dict.audit.summary,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="block max-w-[22rem] truncate" title={row.original.summary}>
            {row.original.summary || '—'}
          </span>
        ),
      },
      {
        id: 'resource',
        header: dict.audit.resource,
        enableSorting: false,
        cell: ({ row }) => (
          <span className="mono block max-w-[14rem] truncate text-fg-muted" title={row.original.resourceId}>
            {row.original.resourceKind} · {row.original.resourceId}
          </span>
        ),
      },
    ],
    [actionLabel, dateFmt, dict.audit],
  );

  return (
    <section className="content-panel" aria-labelledby="audit-title" data-testid="audit-panel">
      <h2 id="audit-title" className="section-title">
        {dict.audit.title}
      </h2>
      <p className="page-description">{dict.audit.hint}</p>
      <DataTable
        className="mt-3"
        columns={columns}
        data={events}
        rowCount={total}
        pageIndex={page}
        pageSize={pageSize}
        sorting={sorting}
        onSortingChange={setSorting}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        loading={loading}
        emptyLabel={dict.audit.empty}
        labels={{
          pageInfo: dict.audit.pageInfo,
          pageSize: dict.audit.pageSize,
          prev: dict.audit.prev,
          next: dict.audit.next,
        }}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">{dict.audit.searchPlaceholder}</span>
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50">
                <Icon name="search" size={14} />
              </span>
              <input
                className="ds-input pl-8"
                placeholder={dict.audit.searchPlaceholder}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(0);
                }}
                data-testid="audit-search"
              />
            </label>
            <select
              className="ds-input ds-input-auto"
              value={action}
              onChange={(event) => {
                setAction(event.target.value);
                setPage(0);
              }}
              aria-label={dict.audit.action}
              data-testid="audit-action-filter"
            >
              <option value="">{dict.audit.allActions}</option>
              {actions.map((value) => (
                <option key={value} value={value}>
                  {actionLabel(value)}
                </option>
              ))}
            </select>
            {action || query ? (
              <button
                type="button"
                className="ds-btn ds-btn-ghost ds-btn-sm"
                onClick={() => {
                  setAction('');
                  setQuery('');
                  setPage(0);
                }}
                data-testid="audit-clear"
              >
                {dict.audit.clearFilters}
              </button>
            ) : null}
          </div>
        }
      />
    </section>
  );
}
