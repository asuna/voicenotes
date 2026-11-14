'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { cn } from '@/lib/cn';
import { Icon } from '@/components/Icon';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/**
 * shadcn/ui data table (https://ui.shadcn.com/docs/components/data-table) on
 * TanStack Table. Pagination and sorting are server-driven (`manual*`): the
 * caller owns page/row count and refetches, which is what an append-only log
 * needs — the browser must not silently sort or filter just the current page.
 */
export function DataTable<TData>({
  columns,
  data,
  rowCount,
  pageIndex,
  pageSize,
  sorting,
  onSortingChange,
  onPageChange,
  onPageSizeChange,
  toolbar,
  emptyLabel,
  loading = false,
  labels,
  className,
}: {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  rowCount: number;
  pageIndex: number;
  pageSize: number;
  sorting: SortingState;
  onSortingChange: (sorting: SortingState) => void;
  onPageChange: (pageIndex: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  toolbar?: ReactNode;
  emptyLabel: string;
  loading?: boolean;
  labels: { pageInfo: string; prev: string; next: string; pageSize: string };
  className?: string;
}) {
  // Below md the table needs sideways scrolling, so rows render as label/value
  // cards instead. One branch at a time keeps cell testids unique.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const headerLabel = (column: ColumnDef<TData, unknown>) =>
    typeof column.header === 'string' ? column.header : column.id ?? '';

  const pageCount = Math.max(1, Math.ceil(rowCount / pageSize));
  const table = useReactTable({
    data,
    columns,
    state: { sorting, pagination: { pageIndex, pageSize } },
    rowCount,
    manualPagination: true,
    manualSorting: true,
    // Keep the log ordered one way or the other: a third "unsorted" click would
    // silently fall back to the server default and look like a no-op.
    enableSortingRemoval: false,
    onSortingChange: (updater) => {
      onSortingChange(typeof updater === 'function' ? updater(sorting) : updater);
      onPageChange(0);
    },
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className={cn('flex flex-col gap-3', className)} data-testid="data-table">
      {toolbar}
      {narrow ? (
        <div className="flex flex-col gap-2" data-testid="data-table-cards">
          {table.getRowModel().rows.length === 0 ? (
            <p className="ds-card p-6 text-center text-sm text-fg-muted">{loading ? '…' : emptyLabel}</p>
          ) : (
            table.getRowModel().rows.map((row) => (
              <div key={row.id} className="ds-card p-3 flex flex-col gap-1.5" data-state={row.getIsSelected() ? 'selected' : undefined}>
                {row.getVisibleCells().map((cell) => (
                  <div key={cell.id} className="flex items-start gap-2 text-xs">
                    <span className="flex-none font-medium text-fg-muted">
                      {headerLabel(cell.column.columnDef)}
                    </span>
                    <span className="min-w-0 flex-1 text-right break-words">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </span>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      ) : (
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  return (
                    <TableHead
                      key={header.id}
                      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                      style={header.getSize() ? { width: header.getSize() } : undefined}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          className="ds-btn ds-btn-ghost ds-btn-sm -ml-2 gap-1 px-2"
                          onClick={header.column.getToggleSortingHandler()}
                          title={`${header.column.id}: ${sorted === 'asc' ? 'asc' : sorted === 'desc' ? 'desc' : 'unsorted'}`}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <span aria-hidden="true" className="opacity-60">
                            {sorted === 'asc' ? '↑' : sorted === 'desc' ? '↓' : '↕'}
                          </span>
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="py-10 text-center text-sm text-fg-muted">
                  {loading ? '…' : emptyLabel}
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id} data-state={row.getIsSelected() ? 'selected' : undefined}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <span data-testid="data-table-page-info">
          {labels.pageInfo
            .replace('{page}', String(pageIndex + 1))
            .replace('{pages}', String(pageCount))
            .replace('{total}', String(rowCount))}
        </span>
        <label className="ml-auto flex items-center gap-1.5">
          <span>{labels.pageSize}</span>
          <select
            className="ds-input ds-input-auto py-1 text-xs"
            value={pageSize}
            onChange={(event) => {
              onPageSizeChange(Number(event.target.value));
              onPageChange(0);
            }}
            data-testid="data-table-page-size"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="ds-btn ds-btn-outline ds-btn-sm"
            onClick={() => onPageChange(Math.max(0, pageIndex - 1))}
            disabled={pageIndex === 0 || loading}
            aria-label={labels.prev}
            data-testid="data-table-prev"
          >
            <Icon name="caretDown" size={13} className="rotate-90" />
          </button>
          <button
            type="button"
            className="ds-btn ds-btn-outline ds-btn-sm"
            onClick={() => onPageChange(Math.min(pageCount - 1, pageIndex + 1))}
            disabled={pageIndex >= pageCount - 1 || loading}
            aria-label={labels.next}
            data-testid="data-table-next"
          >
            <Icon name="caretDown" size={13} className="-rotate-90" />
          </button>
        </div>
      </div>
    </div>
  );
}
