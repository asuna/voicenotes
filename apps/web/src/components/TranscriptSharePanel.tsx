'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { apiFetch } from '@/lib/api-client';
import type { Dictionary } from '@/lib/i18n';
import { DataTable } from '@/components/ui/data-table';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/Icon';

type ShareLabels = Dictionary['share'];
interface ShareItem {
  id: string;
  /** Composite token the owner can rebuild the public link from; null for
   *  shares created before links became re-displayable. */
  urlToken: string | null;
  includeTranscript: boolean;
  includeAudio: boolean;
  hasPassword: boolean;
  expired: boolean;
  revoked: boolean;
  expiresAt: string | null;
  accessCount: number;
  createdAt: string;
}

const PAGE_SIZE = 10;

/**
 * Share links of one session (Session → Share). Creating is behind a button so
 * the page opens on the links that exist; the options — password, expiry, audio
 * — appear only once someone decides to create a link. Existing links live in
 * the shared data table: what the link is, when it expires, whether it carries
 * the audio, and a delete (revoke) button.
 */
export function TranscriptSharePanel({
  sessionId,
  labels,
  locale,
}: {
  sessionId: string;
  labels: ShareLabels;
  /** A string, not an Intl formatter: this panel is a Client Component and the
   *  page around it renders on the server. */
  locale: 'zh' | 'en';
}) {
  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
        dateStyle: 'short',
        timeStyle: 'short',
      }),
    [locale],
  );
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [includeAudio, setIncludeAudio] = useState(false);
  const [pending, setPending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [createdUrl, setCreatedUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'createdAt', desc: true }]);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  async function loadShares() {
    const response = await apiFetch(`/api/sessions/${sessionId}/shares`);
    if (response.ok) setShares(((await response.json()) as { shares: ShareItem[] }).shares);
  }

  useEffect(() => {
    void loadShares();
  }, [sessionId]);

  /** Revoked links are gone for good, so they do not belong in the table. */
  const visible = useMemo(() => shares.filter((share) => !share.revoked), [shares]);

  const sorted = useMemo(() => {
    const sort = sorting[0];
    if (!sort) return visible;
    const direction = sort.desc ? -1 : 1;
    return [...visible].sort((left, right) => {
      if (sort.id === 'accessCount') return (left.accessCount - right.accessCount) * direction;
      return (Date.parse(left.createdAt) - Date.parse(right.createdAt)) * direction;
    });
  }, [visible, sorting]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(pageIndex, pageCount - 1);
  const pageRows = sorted.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  async function createShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setCreatedUrl('');
    try {
      const response = await apiFetch(`/api/sessions/${sessionId}/shares`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          includeTranscript: true,
          includeAudio,
          ...(password ? { password } : {}),
          ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        }),
      });
      if (!response.ok) throw new Error('create_failed');
      const { shareId, urlToken } = (await response.json()) as { shareId: string; urlToken: string };
      setCreatedUrl(`${window.location.origin}/share/${shareId}?token=${encodeURIComponent(urlToken)}`);
      setCopied(false);
      setPassword('');
      setExpiresAt('');
      setIncludeAudio(false);
      setCreating(false);
      setPageIndex(0);
      await loadShares();
    } catch {
      setError(labels.createFailed);
    } finally {
      setPending(false);
    }
  }

  function cancelCreate() {
    setCreating(false);
    setError('');
    setPassword('');
    setExpiresAt('');
    setIncludeAudio(false);
  }

  async function revoke(id: string) {
    setBusyId(id);
    try {
      const response = await apiFetch(`/api/shares/${id}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) {
        setError(labels.deleteFailed);
        return;
      }
      await loadShares();
    } catch {
      setError(labels.deleteFailed);
    } finally {
      setBusyId(null);
    }
  }

  async function updateAudio(id: string, next: boolean) {
    setBusyId(id);
    try {
      const response = await apiFetch(`/api/shares/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ includeAudio: next }),
      });
      if (response.ok) await loadShares();
    } finally {
      setBusyId(null);
    }
  }

  async function copyLink() {
    await navigator.clipboard.writeText(createdUrl);
    setCopied(true);
  }

  /** Full public URL of a listed share; the token is long, so it stays hidden
   *  until the owner asks for it. */
  function shareUrl(share: ShareItem): string | null {
    if (!share.urlToken) return null;
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return `${origin}/share/${share.id}?token=${encodeURIComponent(share.urlToken)}`;
  }

  async function copyShareUrl(share: ShareItem): Promise<void> {
    const url = shareUrl(share);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(share.id);
    } catch {
      // Clipboard access can be denied; the revealed input stays selectable.
    }
  }

  const columns = useMemo<ColumnDef<ShareItem, unknown>[]>(
    () => [
      {
        id: 'link',
        header: labels.linkColumn,
        enableSorting: false,
        cell: ({ row }) => {
          const share = row.original;
          const open = revealed === share.id;
          const url = open ? shareUrl(share) : null;
          return (
            <div className="share-link-cell">
              <div className="share-link-head">
                <code className="share-link-id">#{share.id.slice(0, 8)}</code>
                <Badge tone={share.expired ? 'warn' : 'accent'}>
                  {share.expired ? labels.expired : labels.active}
                </Badge>
                {share.hasPassword ? (
                  <span className="share-link-lock" title={labels.passwordProtected}>
                    🔒<span className="sr-only">{labels.passwordProtected}</span>
                  </span>
                ) : null}
                {share.urlToken ? (
                  <button
                    type="button"
                    className="btn btn-link"
                    aria-expanded={open}
                    onClick={() => setRevealed(open ? null : share.id)}
                    data-testid={`share-link-toggle-${share.id}`}
                  >
                    {open ? labels.hideLink : labels.showLink}
                  </button>
                ) : null}
              </div>
              {open && url ? (
                <div className="share-link-reveal">
                  <input
                    readOnly
                    value={url}
                    aria-label={labels.linkColumn}
                    onFocus={(event) => event.currentTarget.select()}
                    data-testid={`share-link-${share.id}`}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void copyShareUrl(share)}
                    data-testid={`share-link-copy-${share.id}`}
                  >
                    <Icon name="copy" size={14} />
                    {copiedId === share.id ? labels.copied : labels.copy}
                  </button>
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'createdAt',
        header: labels.createdColumn,
        cell: ({ row }) => dateFmt.format(new Date(row.original.createdAt)),
      },
      {
        id: 'expiresAt',
        header: labels.expiresColumn,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.expiresAt ? dateFmt.format(new Date(row.original.expiresAt)) : <span className="text-fg-muted">{labels.neverExpires}</span>,
      },
      {
        id: 'accessCount',
        header: labels.accessCount,
        cell: ({ row }) => <span data-testid={`share-access-${row.original.id}`}>{row.original.accessCount}</span>,
      },
      {
        id: 'includeAudio',
        header: labels.audioColumn,
        enableSorting: false,
        cell: ({ row }) => (
          <label className="share-audio-toggle">
            <input
              type="checkbox"
              checked={row.original.includeAudio}
              disabled={row.original.expired || busyId === row.original.id}
              onChange={(event) => void updateAudio(row.original.id, event.target.checked)}
              data-testid={`share-audio-toggle-${row.original.id}`}
            />
            <span className="sr-only">{labels.audioColumn}</span>
          </label>
        ),
      },
      {
        id: 'actions',
        header: labels.actionsColumn,
        enableSorting: false,
        cell: ({ row }) => (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busyId === row.original.id}
            onClick={() => void revoke(row.original.id)}
            data-testid={`share-delete-${row.original.id}`}
          >
            <Icon name="delete" size={14} />
            {labels.delete}
          </button>
        ),
      },
    ],
    [labels, dateFmt, busyId, revealed, copiedId],
  );

  return (
    <section className="content-panel share-panel" aria-labelledby="transcript-share-title" data-testid="share-panel">
      <h2 id="transcript-share-title" className="sidebar-title">{labels.title}</h2>
      <p className="field-hint">{labels.hint}</p>

      {creating ? (
        <form className="share-form" onSubmit={createShare} data-testid="share-create-form" aria-busy={pending}>
          <label className="field">
            <span>{labels.password}</span>
            <input
              type="password"
              minLength={6}
              maxLength={200}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={labels.passwordHint}
              autoComplete="new-password"
              data-testid="share-create-password"
            />
          </label>
          <label className="field">
            <span>{labels.expiresAt}</span>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              data-testid="share-create-expires"
            />
          </label>
          <label className="field share-form-toggle">
            <input
              type="checkbox"
              checked={includeAudio}
              onChange={(event) => setIncludeAudio(event.target.checked)}
              data-testid="share-create-audio"
            />
            <span>{labels.includeAudio}</span>
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={pending} data-testid="share-create-submit">
              {pending ? labels.creating : labels.create}
            </button>
            <button className="btn" type="button" onClick={cancelCreate} disabled={pending}>
              {labels.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div className="form-actions">
          <button className="btn btn-primary" type="button" onClick={() => setCreating(true)} data-testid="share-create-open">
            <Icon name="plus" size={16} />
            {labels.create}
          </button>
        </div>
      )}

      {error ? <p className="error-banner" role="alert">{error}</p> : null}
      {createdUrl ? (
        <div className="share-created" role="status">
          <p>{labels.linkReady}</p>
          <input aria-label={labels.linkReady} readOnly value={createdUrl} onFocus={(event) => event.currentTarget.select()} />
          <button className="btn" type="button" onClick={() => void copyLink()}>
            {copied ? labels.copied : labels.copy}
          </button>
        </div>
      ) : null}

      <p className="sidebar-title share-existing">{labels.existingShares}</p>
      <DataTable
        columns={columns}
        data={pageRows}
        rowCount={sorted.length}
        pageIndex={currentPage}
        pageSize={pageSize}
        sorting={sorting}
        onSortingChange={(next) => {
          setSorting(next);
          setPageIndex(0);
        }}
        onPageChange={setPageIndex}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPageIndex(0);
        }}
        emptyLabel={labels.noShares}
        labels={{
          pageInfo: labels.pageInfo,
          prev: labels.prev,
          next: labels.next,
          pageSize: labels.pageSizeLabel,
        }}
      />
    </section>
  );
}
