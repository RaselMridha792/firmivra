'use client';

import {
  ESIGN_ERRORS,
  ESIGN_STATUS_LABELS,
  EsignRequestStatus,
  type EsignFolderKind,
  type EsignQuickFilter,
  type EsignRequestRow,
  type ListEsignRequestsQuery,
} from '@firmivra/types';
import { Button, Card, Input, Select, Table, type Column } from '@firmivra/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ellipsis, FileText } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useFirmTimeZone } from '../../app/firm/(workspace)/intake-forms/_components/expiry';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { shouldRetry, useApiQuery } from '../../lib/query';
import { shortDate } from './format';
import { FolderBar, MoveToFolder } from './folders';
import { rowAction } from './row-action';
import { StatusBadge } from './status-badge';

/** The status filter's choices: all request statuses. */
const STATUSES = EsignRequestStatus.options;

const RANGES = [
  { value: '7', label: 'Last 7 Days' },
  { value: '30', label: 'Last 30 Days' },
  { value: '90', label: 'Last 90 Days' },
  { value: 'all', label: 'All Time' },
];

/**
 * FS-R34 (#71 item 8): a row's next valid action. Remind and Download act here, as on the
 * request's page; the others open the place where it is done.
 */
function NextStep({ r }: { r: EsignRequestRow }) {
  const action = rowAction(r);
  const [done, setDone] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const link =
    'inline-flex min-h-11 items-center whitespace-nowrap font-medium text-link underline-offset-2 hover:underline';
  if (action.kind === 'link')
    return (
      <Link href={action.href} className={link} data-testid="row-next-step">
        {action.label}
      </Link>
    );
  async function run() {
    setBusy(true);
    setFailed(undefined);
    try {
      if (action.kind === 'remind') {
        await api.esign.remind(r.id);
        setDone('Reminder sent');
      } else {
        const file = await api.esign.download(r.id, 'final');
        window.open(file.url, '_blank', 'noopener');
      }
    } catch (e) {
      setFailed(errorMessage(e, ESIGN_ERRORS));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="flex flex-col">
      {done ? (
        <span role="status" className="text-sm text-success" data-testid="row-next-done">
          {done}
        </span>
      ) : (
        <button
          type="button"
          className={`${link} text-left disabled:opacity-60`}
          disabled={busy}
          aria-label={`${action.label}: ${r.title}`}
          onClick={() => void run()}
          data-testid="row-next-step"
        >
          {action.label}
        </button>
      )}
      {failed ? (
        <span role="alert" className="text-sm text-danger">
          {failed}
        </span>
      ) : null}
    </span>
  );
}

/** The first of the last `days` calendar days (today included), as the list's `from` (UTC). */
const firstOfLast = (days: number) =>
  new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** format.ts's date, kept on one line in a table cell. */
const cellDate = (iso: string | null, zone?: string) => (
  // FS-live: keep adjacent date columns from running together at narrow desktop widths.
  <span className="inline-block whitespace-nowrap px-1">{shortDate(iso, zone)}</span>
);

/** Who a request waits on, and how many have signed when there is more than one signer. */
const waitingOn = (r: EsignRequestRow) => {
  const names = r.nextAction.waitingOn.join(', ');
  const count = r.signerCount > 1 ? `${r.signedCount} of ${r.signerCount} signed` : '';
  return [names, count && (names ? `(${count})` : count)].filter(Boolean).join(' ') || '–';
};

export interface RequestsFilters {
  q: string;
  status: EsignRequestStatus | '';
  clientId: string;
  range: string;
  /** FS-R35: '' every folder, 'none' in no folder, or a folder id (drafts and signed only). */
  folder?: string;
}

/** Which list these filters give: the pages kept for one are not another's. */
const listKeyOf = (f: RequestsFilters, quick: EsignQuickFilter | undefined) =>
  JSON.stringify([
    quick ?? '',
    quick ? '' : f.status,
    f.q.trim(),
    f.clientId,
    f.range === 'all' ? '' : firstOfLast(Number(f.range)),
    quick ? '' : (f.folder ?? ''),
  ]);

/** FS-R35: the folder kind a status filter shows, if any. */
const FOLDER_KIND: Partial<Record<EsignRequestStatus, 'DRAFT' | 'SIGNED'>> = {
  DRAFT: 'DRAFT',
  NEEDS_APPROVAL: 'DRAFT',
  COMPLETED: 'SIGNED',
};

interface RequestsTableProps {
  /** Rows per page: 5 on the dashboard, more on All requests. */
  limit: number;
  /** The filters to start with (All requests reads them from its address). */
  initial?: Partial<RequestsFilters>;
  /** All requests' quick filter. It replaces the status filter, which it already narrows. */
  quickFilter?: EsignQuickFilter;
  /** A client's own tab: no client filter, always this client. */
  clientId?: string;
  caption: string;
  /** All requests: also Sender, Waiting on and Expires (the spec's columns). */
  detailed?: boolean;
  /** Dashboard-only compact presentation; queries and controls are identical. */
  compact?: boolean;
  /** FS-R35: may create, rename, delete folders and move rows (not a Viewer). */
  canManageFolders?: boolean;
}

/**
 * Signature requests with the mockup's search, status, client and date filters. The dashboard's
 * Recent Documents, All requests and a client's Signatures tab all use it.
 */
export function RequestsTable({
  limit,
  initial,
  clientId,
  caption,
  quickFilter,
  detailed = false,
  compact = false,
  canManageFolders = false,
}: RequestsTableProps) {
  // FS-D05: every date in this table uses the firm's saved zone, not the viewer's.
  const zone = useFirmTimeZone();
  // FS-R34 / FS-D03: keep the list's own filters when opening a request and coming back.
  const storageKey = detailed ? 'firmivra-esign-request-filters' : null;
  const saved = (): Partial<RequestsFilters> => {
    if (!storageKey || typeof window === 'undefined') return {};
    try {
      const raw = sessionStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Partial<RequestsFilters>) : {};
    } catch {
      return {};
    }
  };
  // The saved filters (the date range included) survive a round trip to a request's detail page;
  // only an explicit ?status= from the address (a dashboard counter) wins over them
  // (#73/esign-dashboard:59). All requests always passes range 'all', so it is only the default.
  const [filters, setFilters] = useState<RequestsFilters>(() => ({
    q: '',
    status: '',
    clientId: '',
    range: '30',
    ...initial,
    ...saved(),
    ...(initial?.status ? { status: initial.status } : {}),
  }));
  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(filters));
    } catch {
      // Storage can be disabled; the list still works for this visit.
    }
  }, [filters, storageKey]);
  // The cursors of the pages before this one, for Previous. Any new filter starts at page 1.
  // FS-R34 (#71 item 7): the page is kept with the filters, so coming back from a request opens
  // the same page (Previous still works: the earlier pages' cursors are kept too). A cursor belongs
  // to one list, so it is kept with that list's filters and used again only for the same ones.
  const pageKey = storageKey ? `${storageKey}-page` : null;
  const listKey = listKeyOf(filters, quickFilter);
  const [cursors, setCursors] = useState<(string | undefined)[]>(() => {
    if (!pageKey || typeof window === 'undefined') return [undefined];
    try {
      const kept = JSON.parse(sessionStorage.getItem(pageKey) ?? 'null') as {
        list?: unknown;
        cursors?: unknown;
      } | null;
      const raw = kept?.list === listKey ? kept.cursors : null;
      return Array.isArray(raw) && raw.length > 0 && raw[0] === null
        ? raw.map((c) => (typeof c === 'string' ? c : undefined))
        : [undefined];
    } catch {
      return [undefined];
    }
  });
  useEffect(() => {
    if (!pageKey) return;
    try {
      const kept = { list: listKey, cursors: cursors.map((c) => c ?? null) };
      sessionStorage.setItem(pageKey, JSON.stringify(kept));
    } catch {
      // Storage can be disabled; the list still works for this visit.
    }
  }, [cursors, listKey, pageKey]);
  const cursor = cursors.at(-1);
  const [shownQuick, setShownQuick] = useState(quickFilter);
  if (shownQuick !== quickFilter) {
    setShownQuick(quickFilter);
    setCursors([undefined]);
  }
  // Typing waits a moment before it searches.
  // FS-R34: q starts from the restored filters, so the visible box keeps its search after a
  // return from a request's detail page. No effect needed: the value is already in state.
  const [q, setQ] = useState(() => filters.q);
  // The search last applied: only a changed search goes back to page 1 (not the first render,
  // which would undo the page kept from before).
  const [appliedQ, setAppliedQ] = useState(() => filters.q);
  useEffect(() => {
    if (q === appliedQ) return;
    const timer = setTimeout(() => {
      setAppliedQ(q);
      setFilters((f) => (f.q === q ? f : { ...f, q }));
      setCursors((c) => (c.length > 1 ? [undefined] : c));
    }, 300);
    return () => clearTimeout(timer);
  }, [q, appliedQ]);
  // FS-R35: All requests filtered to Draft, Needs approval or Completed shows that kind's folders.
  const folderKind =
    (detailed && !quickFilter && filters.status && FOLDER_KIND[filters.status]) || null;
  const folder = folderKind ? (filters.folder ?? '') : '';
  const query: ListEsignRequestsQuery = {
    limit,
    ...(filters.q.trim() && { q: filters.q.trim() }),
    ...(filters.status && !quickFilter && { status: filters.status }),
    ...((clientId ?? filters.clientId) && { clientId: clientId ?? filters.clientId }),
    ...(filters.range !== 'all' && { from: firstOfLast(Number(filters.range)) }),
    ...(quickFilter && { quickFilter }),
    ...(folder && { folderId: folder }),
    ...(cursor && { cursor }),
  };
  const list = useQuery({
    queryKey: ['esign', 'requests', 'list', query],
    queryFn: () => api.esign.list(query),
    // The old page stays while the next loads, so the table doesn't flash empty.
    placeholderData: keepPreviousData,
    retry: shouldRetry,
  });

  function change(next: Partial<RequestsFilters>) {
    setCursors([undefined]);
    setFilters((f) => ({ ...f, ...next }));
  }

  const columns: Column<EsignRequestRow>[] = [
    {
      id: 'title',
      label: 'Document Name',
      cell: (r) => (
        <Link
          href={`/firm-sign/requests/${r.id}`}
          className="inline-flex items-center gap-2 font-medium text-heading hover:underline"
        >
          <FileText aria-hidden className="size-5 shrink-0 text-danger" />
          {r.title}
        </Link>
      ),
    },
    ...(clientId
      ? []
      : [
          {
            id: 'client',
            label: 'Client',
            cell: (r: EsignRequestRow) => (
              <span className="font-medium text-text">{r.client?.displayName ?? '–'}</span>
            ),
          },
        ]),
    ...(detailed
      ? [
          {
            id: 'sender',
            label: 'Sender',
            cell: (r: EsignRequestRow) => r.sender.name,
          },
        ]
      : []),
    {
      id: 'status',
      label: 'Status',
      cell: (r) => (
        <span className="whitespace-nowrap">
          <StatusBadge status={r.status} />
        </span>
      ),
    },
    ...(detailed
      ? [{ id: 'waiting', label: 'Waiting On', cell: (r: EsignRequestRow) => waitingOn(r) }]
      : []),
    { id: 'sent', label: 'Sent Date', cell: (r) => cellDate(r.sentAt, zone) },
    // The list is sorted and filtered on this date, so every row shows it.
    { id: 'activity', label: 'Last Activity', cell: (r) => cellDate(r.lastActivityAt, zone) },
    ...(folderKind
      ? [
          {
            id: 'folder',
            label: 'Folder',
            cell: (r: EsignRequestRow) =>
              canManageFolders ? (
                <MoveToFolder
                  kind={folderKind}
                  itemName={r.title}
                  folderId={r.folderId}
                  move={(folderId) => api.esign.folders.moveRequest(r.id, { folderId })}
                />
              ) : (
                <FolderName kind={folderKind} id={r.folderId} />
              ),
          },
        ]
      : []),
    ...(detailed
      ? [
          {
            id: 'expires',
            label: 'Expires',
            cell: (r: EsignRequestRow) => cellDate(r.expiresAt, zone),
          },
          // FS-R34 (#71 item 8): the next valid action, right in the row.
          {
            id: 'next',
            label: 'Next Step',
            cell: (r: EsignRequestRow) => <NextStep r={r} />,
          },
        ]
      : []),
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) => (
        <Link
          href={`/firm-sign/requests/${r.id}`}
          aria-label={`Open ${r.title}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-heading hover:bg-brand-50"
        >
          <Ellipsis aria-hidden className="size-5" />
        </Link>
      ),
    },
  ];

  const page = cursors.length - 1;
  const next = list.data?.nextCursor ?? null;
  // Rows changed between pages and this later page came back empty.
  const emptyLater = page > 0 && list.data?.items.length === 0;
  const nextPage = () => next && setCursors((c) => [...c, next]);
  const previousPage = () => setCursors((c) => (c.length > 1 ? c.slice(0, -1) : c));
  return (
    <div
      className={`flex flex-col ${compact ? 'min-w-0 gap-3 [&_td]:px-2 [&_td]:py-2 [&_th]:px-2 [&_th]:py-2 [&_table]:text-xs' : 'gap-4'}`}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(140px,1fr))]">
        <Input
          label="Search documents"
          type="search"
          value={q}
          // The API's search takes 100 characters.
          maxLength={100}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          label="Status"
          disabled={!!quickFilter}
          value={quickFilter ? '' : filters.status}
          onChange={(e) =>
            change({ status: e.target.value as RequestsFilters['status'], folder: '' })
          }
          options={[
            { value: '', label: 'All Statuses' },
            ...STATUSES.map((s) => ({ value: s, label: ESIGN_STATUS_LABELS[s] })),
          ]}
        />
        {!clientId && (
          <ClientFilter value={filters.clientId} onChange={(id) => change({ clientId: id })} />
        )}
        <Select
          label="Last activity"
          value={filters.range}
          onChange={(e) => change({ range: e.target.value })}
          options={RANGES}
        />
      </div>
      {folderKind && (
        <FolderBar
          kind={folderKind}
          value={folder}
          onChange={(next) => change({ folder: next })}
          canManage={canManageFolders}
        />
      )}
      {list.isError && !list.data ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(list.error, ESIGN_ERRORS)}
        </p>
      ) : emptyLater ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted">Nothing more on this page.</p>
          <Button variant="outline" onClick={() => setCursors([undefined])}>
            Back to page 1
          </Button>
        </div>
      ) : (
        <>
          {compact && !!list.data?.items.length && (
            <div
              className="flex flex-col gap-3 lg:hidden"
              data-testid="firm-sign-document-cards"
              aria-busy={list.isPlaceholderData}
            >
              {list.data.items.map((row) => (
                <Card key={row.id} className="min-w-0 p-3!">
                  <dl className="flex flex-col gap-2">
                    {columns.map((column) => (
                      <div key={column.id} className="min-w-0 break-words">
                        <dt className="text-xs text-muted">{column.label}</dt>
                        <dd className="text-sm">{column.cell(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              ))}
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                <p aria-live="polite">Page {page + 1}</p>
                <Button variant="secondary" disabled={page === 0} onClick={previousPage}>
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  disabled={!next || list.isPlaceholderData}
                  onClick={nextPage}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
          <div
            aria-busy={list.isPlaceholderData}
            className={`${compact && list.data?.items.length ? 'hidden lg:block' : ''} ${list.isPlaceholderData ? 'opacity-60' : ''}`}
          >
            <Table
              caption={caption}
              tableClassName={
                compact ? 'lg:table-fixed [&_td]:break-words [&_th]:whitespace-normal' : ''
              }
              rows={list.data?.items ?? []}
              columns={
                compact
                  ? columns.map((column) => ({
                      ...column,
                      className:
                        column.id === 'title'
                          ? 'lg:w-1/3'
                          : column.id === 'actions'
                            ? 'lg:w-16'
                            : undefined,
                    }))
                  : columns
              }
              rowKey={(r) => r.id}
              loading={list.isPending}
              pageSize={limit}
              emptyTitle="No signature requests"
              emptyText="Nothing matches these filters."
              // Pages come from the API (cursors); the columns don't sort.
              server={{
                page: page + 1,
                // Not while the next page loads: a second click would skip it.
                hasNext: !!next && !list.isPlaceholderData,
                hasPrevious: page > 0,
                onNext: nextPage,
                onPrevious: previousPage,
                onSort: () => undefined,
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** A row's folder name, for a Viewer. */
function FolderName({ kind, id }: { kind: EsignFolderKind; id: string | null | undefined }) {
  const folders = useApiQuery(['esign', 'folders', kind, {}], () =>
    api.esign.folders.list({ kind }),
  );
  const name = id ? folders.data?.items.find((f) => f.id === id)?.name : undefined;
  return <span className="text-muted">{name ?? '–'}</span>;
}

/**
 * "All Clients" or one client: the first 100 clients the caller may see (archived ones too), by
 * name. A firm with more finds the others with the search box, which also matches the client.
 */
function ClientFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const clients = useApiQuery(['clients', 'list', 'esign-filter'], () =>
    api.clients.list({ limit: 100, status: 'all' }),
  );
  return (
    <Select
      label="Client"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={[
        { value: '', label: 'All Clients' },
        ...(clients.data?.items ?? [])
          .toSorted((a, b) => a.displayName.localeCompare(b.displayName))
          .map((c) => ({ value: c.id, label: c.displayName })),
      ]}
    />
  );
}
