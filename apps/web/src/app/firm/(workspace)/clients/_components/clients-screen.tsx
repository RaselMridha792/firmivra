'use client';

import {
  type ClientListRow,
  type ClientSort,
  type ListClientsQuery,
  roleCan,
  type TeamMember,
} from '@firmivra/types';
import { ActionMenu, Button, EmptyState, Select, Tabs, Toast, type TabItem } from '@firmivra/ui';
import {
  ArrowCounterClockwise,
  Archive,
  CaretDown,
  ChatText,
  ClipboardText,
  DownloadSimple,
  FileArrowUp,
  Flag,
  Pause,
  Plus,
  ShieldCheck,
  Tag,
  Users,
} from '@phosphor-icons/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { clientsPlaceFrom } from '../../../../../lib/clients-place';
import { PageState } from '../../../../../components/page-state';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { TEAM } from '../../../setup/_components/shared';
import { BulkRequestDocumentDialog, BulkSendIntakeDialog, bulkMessageHref } from './bulk-outreach';
import {
  AddClientDialog,
  type BulkClient,
  BulkDialog,
  type BulkKind,
  ExportDialog,
} from './clients-dialogs';
import { ClientsFilterRow } from './clients-filters';
import { ClientsKpis } from './clients-kpis';
import { ClientCards, ClientsTable, type RowAction } from './clients-table';
import {
  type ClientFilters,
  CLIENTS_SUMMARY,
  clientsListKey,
  filtersForTab,
  NO_FILTERS,
  PAGE_SIZES,
  tabFor,
} from './list-parts';
import { BackToDashboard } from '../../../../../components/back-to-dashboard';
import type { ClientsPlace } from '../../../../../lib/clients-place';
import { useListPlace } from './list-place';

/** Waits until typing pauses, so each key press doesn't send a request. */
function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The API's query from the filters. A range whose start is after its end is left out. */
function listQuery(filters: ClientFilters, search: string, manager: boolean) {
  const range = filters.from && filters.to && filters.from > filters.to ? null : filters;
  return {
    status: filters.records,
    ...(search ? { search } : {}),
    ...(filters.serviceId ? { serviceId: filters.serviceId } : {}),
    ...(!filters.serviceId && filters.serviceIds ? { serviceIds: filters.serviceIds } : {}),
    ...(filters.clientStatus ? { clientStatus: filters.clientStatus } : {}),
    ...(manager && filters.assignedUserId ? { assignedUserId: filters.assignedUserId } : {}),
    ...(range?.from ? { lastActivityFrom: range.from } : {}),
    ...(range?.to ? { lastActivityTo: range.to } : {}),
    ...(filters.owes ? { owes: filters.owes } : {}),
    // D4: a dashboard service card's clients.
    ...(filters.serviceId && filters.engagementStatus
      ? { engagementStatus: filters.engagementStatus }
      : {}),
    ...(filters.serviceId && filters.completedFrom ? { completedFrom: filters.completedFrom } : {}),
    ...(filters.serviceId && filters.completedTo ? { completedTo: filters.completedTo } : {}),
    // Review 2 (K1): a past period's dashboard card, the books as they stood at its end.
    ...(filters.asOf ? { asOf: filters.asOf } : {}),
    // Octavia's E2 additions. A range whose start is after its end is left out.
    ...(filters.addedFrom ? { addedFrom: filters.addedFrom } : {}),
    ...span('deadline', filters.deadlineFrom, filters.deadlineTo),
    ...span('appointment', filters.appointmentFrom, filters.appointmentTo),
    ...(filters.accountType ? { accountType: filters.accountType } : {}),
    ...(/^[A-Z]{2}$/.test(filters.state) ? { state: filters.state } : {}),
    ...(filters.area.trim() ? { place: filters.area.trim().slice(0, 100) } : {}),
    ...(filters.balance ? { balance: filters.balance } : {}),
    ...(filters.documents ? { documents: filters.documents } : {}),
    ...(filters.tagId ? { tagId: filters.tagId } : {}),
    ...(filters.source ? { source: filters.source as ListClientsQuery['source'] } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
  } satisfies ListClientsQuery;
}

function span<K extends 'deadline' | 'appointment'>(key: K, from: string, to: string) {
  if (from && to && from > to) return {};
  return {
    ...(from ? { [`${key}From`]: from } : {}),
    ...(to ? { [`${key}To`]: to } : {}),
  } as Partial<Record<`${K}From` | `${K}To`, string>>;
}

const SORTS: { value: ClientSort; label: string }[] = [
  { value: 'NEWEST', label: 'Newest first' },
  { value: 'OLDEST', label: 'Oldest first' },
  { value: 'NAME_ASC', label: 'Name A to Z' },
  { value: 'NAME_DESC', label: 'Name Z to A' },
];

type Pending = {
  kind: BulkKind;
  clients: BulkClient[];
  /** Mark Inactive: Change Status with Inactive chosen. */
  status?: 'INACTIVE';
} | null;

/** A dashboard service card's clients (D4) in words: "Completed engagements, Nov 1 to Nov 7". */
const ENGAGEMENT_WORDS: Record<string, string> = {
  PENDING: 'Pending engagements',
  ACTIVE: 'Active engagements',
  COMPLETED: 'Completed engagements',
  CANCELLED: 'Cancelled engagements',
};

/**
 * The firm's Clients list (clients.jpg): KPI cards, tabs by stage and service, filters, Add New
 * Client, Bulk Actions, the table and numbered pages. Owner and Admin see every client; Staff see
 * the clients assigned to them (the API decides) and no assignee filter, bulk or archive controls.
 */
export function ClientsScreen({
  initialSearch = '',
  initialPlace,
  initialAdding = false,
  fromDashboard = false,
}: {
  initialSearch?: string;
  /** The list's place from its address (Octavia's E7: Back and Return to Clients restore it). */
  initialPlace?: ClientsPlace;
  /** Open Add Client at once (the dashboard's shortcuts). */
  initialAdding?: boolean;
  /** Opened from the dashboard (Total Clients, Add Client): Back to Dashboard (Octavia's K2). */
  fromDashboard?: boolean;
}) {
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  // On the browser's Back, Next shows this page as it was first drawn: the place comes from the
  // address as it is now, not from the first render's props.
  const params = useSearchParams();
  const [start] = useState(() =>
    initialPlace ? clientsPlaceFrom(Object.fromEntries(params)) : undefined,
  );
  const [filters, setFilters] = useState<ClientFilters>(() => {
    if (!start) return { ...NO_FILTERS, search: initialSearch };
    const { page: _page, limit: _limit, sort: _sort, ...place } = start;
    return {
      ...NO_FILTERS,
      ...place,
      clientStatus: place.clientStatus as ClientFilters['clientStatus'],
    };
  });
  const [page, setPage] = useState(start?.page ?? 1);
  const [limit, setLimit] = useState(start?.limit ?? PAGE_SIZES[0] ?? 8);
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(initialAdding);
  const [pending, setPending] = useState<Pending>(null);
  // Clients Review 2 (G7): a document request or an intake form for the selected clients.
  const [outreach, setOutreach] = useState<{
    kind: 'REQUEST' | 'INTAKE';
    clients: { id: string; displayName: string }[];
  } | null>(null);
  const router = useRouter();
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState<false | 'list' | 'selected'>(false);
  // Export (E2 additions): the Owner, and roles whose grid grants it; the API checks the member.
  const mayExport = !!role && roleCan(role, 'CLIENTS', 'EXPORT');
  // G7: each outreach action shows where the member may use that module; its API checks again.
  const may = (module: 'MESSAGES' | 'DOCUMENTS' | 'INTAKE_FORMS') =>
    !!role && roleCan(role, module, 'VIEW');

  // The API refuses control characters and more than 100 characters (SearchText).
  const search = useSettled(filters.search.replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim());
  // Clients Review 2 (G12): the order, for the table and the cards alike. It is part of the list's
  // place too, so Back and Return to Clients bring the same order back (Clients §6).
  const [sort, setSort] = useState<ClientSort>(start?.sort || 'NEWEST');
  const query = useMemo<ListClientsQuery>(
    () => ({
      ...listQuery(filters, search, manager),
      page,
      limit,
      ...(sort === 'NEWEST' ? {} : { sort }),
    }),
    [filters, search, manager, page, limit, sort],
  );
  const summary = useApiQuery(CLIENTS_SUMMARY, () => api.clients.summary());
  const list = useApiQuery(clientsListKey(query), () => api.clients.list(query));
  useListPlace(
    { ...filters, search, sort: sort === 'NEWEST' ? '' : sort, page, limit },
    fromDashboard,
    Boolean(list.data),
  );
  // The firm's people for the staff filter and Assign: Owner and Admin only (403 for Staff).
  const team = useApiQuery(
    manager ? TEAM : [...TEAM, 'not-a-manager'],
    (): Promise<TeamMember[]> => (manager ? api.team.list() : Promise.resolve([])),
  );
  // SM08: with their workload, for Assign's advisory warning.
  const members = (team.data ?? [])
    .filter((m) => m.status === 'ACTIVE')
    .map((m) => ({
      userId: m.user.id,
      name: m.user.name,
      ...(m.workload ? { workload: m.workload } : {}),
    }));
  const services = summary.data?.counts.byService ?? [];

  // After an archive empties the last page, step back to the new last page.
  const lastPage = list.data ? Math.max(1, Math.ceil(list.data.total / limit)) : page;
  if (page > lastPage) setPage(lastPage);

  const change = (patch: Partial<ClientFilters>) => {
    setFilters((was) => ({ ...was, ...patch }));
    setPage(1);
    setSelected([]);
  };
  const reset = () => change(NO_FILTERS);
  const filtered =
    Boolean(search) ||
    Object.entries(NO_FILTERS).some(
      ([key, value]) => key !== 'search' && filters[key as keyof ClientFilters] !== value,
    );

  const counts = summary.data?.counts;
  const tabs: TabItem[] = [
    { id: 'all', label: 'All Clients', count: counts?.all },
    { id: 'active', label: 'Active', count: counts?.active },
    { id: 'new', label: 'New', count: counts?.new },
    ...services.map((s) => ({ id: `service:${s.id}`, label: s.name, count: s.count })),
    { id: 'inactive', label: 'Inactive', count: counts?.inactive },
    // Octavia's E2 additions: the creation date (New stays the stage) and the archived records.
    { id: 'recent', label: 'Added Last 30 Days' },
    { id: 'archived', label: 'Archived' },
  ];
  const selectTab = (id: string) => change(filtersForTab(id, filters));

  // The list's states; its Try again reloads the cards and tabs too.
  const listAndSummary: typeof list = {
    ...list,
    refetch: (options) => {
      void summary.refetch();
      return list.refetch(options);
    },
  };

  const rows = list.data?.items ?? [];
  const chosen = (ids: string[]) =>
    rows
      .filter((r) => ids.includes(r.id))
      .map((r) => ({
        id: r.id,
        displayName: r.displayName,
        assignedUserId: r.assignedTo?.userId ?? null,
        // R18: the dialog's preview of what will change.
        archived: !!r.archivedAt,
        status: r.status,
      }));
  const openBulk = (kind: BulkKind, status?: 'INACTIVE') =>
    setPending({ kind, clients: chosen(selected), ...(status ? { status } : {}) });
  const onRowAction = (client: ClientListRow, action: RowAction) =>
    setPending({
      kind: action,
      clients: [
        {
          id: client.id,
          displayName: client.displayName,
          assignedUserId: client.assignedTo?.userId ?? null,
          archived: !!client.archivedAt,
          status: client.status,
        },
      ],
    });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {fromDashboard ? <BackToDashboard /> : null}
      <header>
        <h1 data-testid="page-title" className="font-display text-3xl font-bold text-heading">
          Clients
        </h1>
        <p className="mt-1 text-muted">
          Manage your clients, view their status, and stay on top of what&apos;s happening with your
          firm.
        </p>
      </header>

      <ClientsKpis
        summary={summary}
        onTab={selectTab}
        owes={filters.owes}
        onOwes={(owes) => change({ owes })}
      />

      <section aria-label="Client list" className="min-w-0">
        <div className="min-w-0 [&_[role=tab]]:min-h-10 [&_[role=tab]]:!text-xs [&_[role=tab]]:flex-1 [&_[role=tab]]:whitespace-nowrap [&_[role=tab]]:justify-center [&_[role=tab]]:rounded-b-none [&_[role=tab]]:px-3 [&_[role=tab][aria-selected=false]]:font-normal [&_[role=tab][aria-selected=true]]:font-semibold">
          <Tabs
            label="Client views"
            variant="pill"
            items={tabs}
            value={tabFor(filters)}
            onChange={selectTab}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 rounded-b-xl bg-surface p-3 shadow-md">
          {filters.asOf ? (
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="as-of-filter">
              <span className="text-muted">On the books at the end of</span>
              <span className="font-semibold text-heading">{filters.asOf}</span>
              <Button
                variant="ghost"
                aria-label="Show the clients on the books today"
                onClick={() => change({ asOf: '' })}
              >
                Show today
              </Button>
            </div>
          ) : null}
          {filters.serviceId &&
          (filters.engagementStatus || filters.completedFrom || filters.completedTo) ? (
            <div
              className="flex flex-wrap items-center gap-2 text-sm"
              data-testid="engagement-filter"
            >
              <span className="text-muted">
                {services.find((s) => s.id === filters.serviceId)?.name ?? 'One service'}:
              </span>
              <span className="font-semibold text-heading">
                {[
                  ENGAGEMENT_WORDS[filters.engagementStatus] ?? 'Engagements',
                  [filters.completedFrom, filters.completedTo].filter(Boolean).join(' to '),
                ]
                  .filter(Boolean)
                  .join(', ')}
              </span>
              <Button
                variant="ghost"
                aria-label="Show every open engagement of this service"
                onClick={() => change({ engagementStatus: '', completedFrom: '', completedTo: '' })}
              >
                Show all
              </Button>
            </div>
          ) : null}
          <ClientsFilterRow
            filters={filters}
            services={services}
            members={members}
            manager={manager}
            onChange={change}
            onReset={reset}
          />
          <div className="flex flex-wrap items-center justify-end gap-3">
            {manager ? (
              <p aria-live="polite" className="mr-auto text-sm font-semibold text-heading">
                {selected.length
                  ? `${selected.length} ${selected.length === 1 ? 'client' : 'clients'} selected`
                  : ''}
              </p>
            ) : null}
            <div className="w-44">
              <Select
                label="Sort by"
                hideLabel
                data-testid="clients-sort"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as ClientSort);
                  setPage(1);
                  setSelected([]);
                }}
                options={SORTS}
              />
            </div>
            {mayExport ? (
              <Button
                variant="secondary"
                data-testid="export-clients"
                className="!min-h-9"
                onClick={() => setExporting('list')}
              >
                <DownloadSimple aria-hidden weight="bold" className="size-4" />
                Export
              </Button>
            ) : null}
            <Button
              data-testid="add-client"
              onClick={() => setAdding(true)}
              className="!min-h-9 !bg-gold-light font-semibold !text-heading hover:brightness-95"
            >
              <Plus aria-hidden weight="bold" className="size-4" />
              Add New Client
            </Button>
            {manager ? (
              selected.length ? (
                <ActionMenu
                  label="Bulk Actions"
                  className="[&>button]:!min-h-9 [&>button]:!px-4"
                  trigger="Bulk Actions"
                  sections={[
                    {
                      title: 'Client Management',
                      items: [
                        {
                          label: 'Assign Staff Member',
                          icon: Users,
                          onSelect: () => openBulk('ASSIGN'),
                        },
                        // Octavia's E2 additions.
                        { label: 'Add Tag', icon: Tag, onSelect: () => openBulk('TAG') },
                        {
                          label: 'Change Status',
                          icon: Flag,
                          onSelect: () => openBulk('STAGE'),
                        },
                        {
                          label: 'Mark Inactive',
                          icon: Pause,
                          onSelect: () => openBulk('STAGE', 'INACTIVE'),
                        },
                        ...(mayExport
                          ? [
                              {
                                label: 'Export Selected',
                                icon: DownloadSimple,
                                onSelect: () => setExporting('selected'),
                              },
                            ]
                          : []),
                      ],
                    },
                    {
                      title: 'Communication',
                      items: [
                        ...(may('MESSAGES')
                          ? [
                              {
                                label: 'Send Message',
                                icon: ChatText,
                                onSelect: () => router.push(bulkMessageHref(chosen(selected))),
                              },
                            ]
                          : []),
                        ...(may('DOCUMENTS')
                          ? [
                              {
                                label: 'Request Document',
                                icon: FileArrowUp,
                                onSelect: () =>
                                  setOutreach({ kind: 'REQUEST', clients: chosen(selected) }),
                              },
                            ]
                          : []),
                        ...(may('INTAKE_FORMS')
                          ? [
                              {
                                label: 'Send Intake Form',
                                icon: ClipboardText,
                                onSelect: () =>
                                  setOutreach({ kind: 'INTAKE', clients: chosen(selected) }),
                              },
                            ]
                          : []),
                      ],
                    },
                    {
                      title: 'Data & Records (Restricted)',
                      items: [
                        {
                          label: 'Archive Clients',
                          icon: Archive,
                          restricted: 'Admin Only',
                          onSelect: () => openBulk('ARCHIVE'),
                        },
                        {
                          label: 'Restore Clients',
                          icon: ArrowCounterClockwise,
                          restricted: 'Admin Only',
                          onSelect: () => openBulk('RESTORE'),
                        },
                      ],
                    },
                  ]}
                  footer={
                    <span className="flex gap-2">
                      <ShieldCheck
                        aria-hidden
                        weight="fill"
                        className="size-5 shrink-0 text-danger"
                      />
                      <span>
                        <span className="block font-semibold text-danger">Restricted Actions</span>
                        Actions marked Admin Only need an Owner or Admin. This helps protect
                        sensitive client data.
                      </span>
                    </span>
                  }
                />
              ) : (
                <Button
                  variant="secondary"
                  disabled
                  title="Select clients first"
                  className="!min-h-9 border-divider font-semibold"
                >
                  Bulk Actions
                  <CaretDown aria-hidden weight="bold" className="size-3.5" />
                </Button>
              )
            ) : null}
          </div>
          {notice ? <Toast message={notice} onDismiss={() => setNotice('')} /> : null}
          <PageState query={listAndSummary}>
            {(data) => {
              if (!data.items.length) {
                return filtered || page > 1 ? (
                  <EmptyState
                    title="No matching clients"
                    description="No client matches these filters. Try another search, or reset the filters."
                    action={
                      <Button variant="secondary" onClick={reset}>
                        Reset Filters
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    title="No clients yet"
                    description="Clients appear here when you approve their sign-up, convert a lead, or add them yourself."
                    action={
                      <Button onClick={() => setAdding(true)}>
                        <Plus aria-hidden weight="bold" className="size-4" />
                        Add New Client
                      </Button>
                    }
                  />
                );
              }
              const props = {
                rows: data.items,
                total: data.total,
                page,
                pageSize: limit,
                manager,
                selected,
                onSelect: setSelected,
                onPage: (next: number) => {
                  setPage(next);
                  setSelected([]);
                },
                onPageSize: (size: number) => {
                  setLimit(size);
                  setPage(1);
                  setSelected([]);
                },
                onAction: onRowAction,
              };
              return (
                <>
                  <div className="hidden min-w-0 xl:block">
                    <ClientsTable {...props} />
                  </div>
                  <div className="min-w-0 xl:hidden">
                    <ClientCards {...props} />
                  </div>
                </>
              );
            }}
          </PageState>
        </div>
      </section>

      {adding ? (
        <AddClientDialog manager={manager} members={members} onClose={() => setAdding(false)} />
      ) : null}
      {exporting ? (
        <ExportDialog
          query={
            exporting === 'selected'
              ? { status: 'all', clientIds: selected }
              : listQuery(filters, search, manager)
          }
          total={exporting === 'selected' ? selected.length : (list.data?.total ?? 0)}
          selected={exporting === 'selected'}
          onClose={() => setExporting(false)}
          onDone={(text) => {
            if (exporting === 'selected') setSelected([]);
            setExporting(false);
            setNotice(text);
          }}
        />
      ) : null}
      {outreach
        ? (() => {
            const Dialog =
              outreach.kind === 'REQUEST' ? BulkRequestDocumentDialog : BulkSendIntakeDialog;
            return (
              <Dialog
                clients={outreach.clients}
                onClose={() => setOutreach(null)}
                onDone={(message) => {
                  setOutreach(null);
                  setSelected([]);
                  setNotice(message);
                }}
              />
            );
          })()
        : null}
      {pending ? (
        <BulkDialog
          kind={pending.kind}
          clients={pending.clients}
          members={members}
          {...(pending.status ? { initialStatus: pending.status } : {})}
          onClose={() => setPending(null)}
          onDone={(message) => {
            setPending(null);
            setSelected([]);
            setNotice(message);
          }}
        />
      ) : null}
    </div>
  );
}
