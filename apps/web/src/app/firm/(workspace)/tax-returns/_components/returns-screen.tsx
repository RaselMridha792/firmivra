'use client';

import {
  type ClientAccountType,
  type TaxReturnRow,
  type TaxReturnSummary,
  TaxReturnTab,
  type TaxReturnWorkflowStatus,
  type TaxReturnsQuery,
} from '@firmivra/types';
import {
  BulkBar,
  DateRangePicker,
  DonutChart,
  Button,
  type KpiTrend,
  Modal,
  SearchField,
  Select,
  Table,
  Toast,
  type Column,
  Skeleton,
  type TileTone,
  tileTones,
} from '@firmivra/ui';
import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowSquareOut,
  ArrowUp,
  Archive,
  Buildings,
  CalendarCheck,
  CheckCircle,
  ClockCountdown,
  EnvelopeSimple,
  FileArrowUp,
  FileText,
  Files,
  Funnel,
  type Icon,
  PaperPlaneTilt,
  PlusCircle,
  PlusSquare,
  Printer,
  Receipt,
  UploadSimple,
  User,
  UserSwitch,
  UsersThree,
  Warning,
  ClockCounterClockwise,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useDeferredValue, useEffect, useState } from 'react';
import { writeListQuery } from '../../../../../lib/list-query';
import { RETURNS_VIEW } from './returns-view';
import { api } from '../../../../../lib/api';
import { OriginLink } from '../../../../../components/origin-link';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { CreateReturnDialog, ImportDialog } from './create-return';
import { Dialog, ReturnMenu, useAct, useManager, useMembers, type Notice } from './return-actions';
import {
  FORM_TYPES,
  ReturnKind,
  STATUS_CHART,
  STATUS_LABEL,
  STATUS_ORDER,
  StatusBadge,
  TABS,
  TR_ERRORS,
  TR_KEY,
  card,
  dayText,
  linkText,
  numericDay,
  outlined,
  primary,
  quiet,
  shortName,
  today,
} from './tr-shared';
import { BackToDashboard } from '../../../../../components/back-to-dashboard';

const TAB_ICON: Record<TaxReturnTab, Icon> = {
  all: FileText,
  personal: User,
  business: Buildings,
  quarterly: CalendarCheck,
  amended: Files,
  prior_year: ClockCounterClockwise,
};
const SORTS: Record<string, NonNullable<TaxReturnsQuery['sort']>> = {
  client: 'client',
  year: 'year',
  status: 'status',
  updated: 'updated',
  due: 'due',
};
const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: 8 }, (_, i) => String(thisYear - i));

type Card = {
  key: keyof Omit<TaxReturnSummary, 'taxYear' | 'progress'>;
  label: string;
  icon: Icon;
  tone: TileTone;
  /** The status the card filters to (Ready for Review/File spans three: no single filter). */
  status?: TaxReturnWorkflowStatus | null;
  /** More of it is bad news (In Preparation, Waiting, Rejected). */
  badWhenUp?: boolean;
};
const CARDS: Card[] = [
  { key: 'total', label: 'Total Returns', icon: FileText, tone: 'blue', status: null },
  {
    key: 'inPreparation',
    label: 'In Preparation',
    icon: ClockCountdown,
    tone: 'amber',
    status: 'IN_PREPARATION',
    badWhenUp: true,
  },
  {
    key: 'waitingOnClient',
    label: 'Waiting on Client',
    icon: UsersThree,
    tone: 'amber',
    status: 'WAITING_ON_CLIENT',
    badWhenUp: true,
  },
  { key: 'readyForReviewOrFile', label: 'Ready for Review/File', icon: Receipt, tone: 'purple' },
  {
    key: 'transmitted',
    label: 'Transmitted',
    icon: PaperPlaneTilt,
    tone: 'green',
    status: 'TRANSMITTED',
  },
  { key: 'accepted', label: 'Accepted', icon: CheckCircle, tone: 'green', status: 'ACCEPTED' },
  {
    key: 'rejected',
    label: 'Rejected',
    icon: Warning,
    tone: 'red',
    status: 'REJECTED',
    badWhenUp: true,
  },
];

/** "↑ 12% vs last month": against the figure at the start of the month, when there was one. */
function trendOf(
  value: number,
  previous: number | null,
  badWhenUp?: boolean,
): KpiTrend | undefined {
  if (previous === null || previous === 0) return undefined;
  const pct = Math.round(((value - previous) / previous) * 100);
  return {
    text: `${Math.abs(pct)}%`,
    direction: pct === 0 ? 'flat' : pct > 0 ? 'up' : 'down',
    good: badWhenUp ? pct <= 0 : pct >= 0,
  };
}

const NEXT_ACTIONS: Record<TaxReturnWorkflowStatus, string> = {
  IN_PREPARATION: 'Prepare return',
  WAITING_ON_CLIENT: 'Await client documents',
  READY_FOR_REVIEW: 'Conduct manager review',
  READY_FOR_SIGNATURE: 'Collect Form 8879 signatures',
  READY_TO_FILE: 'Transmit / Paper file',
  TRANSMITTED: 'Await agency acknowledgment',
  ACCEPTED: 'Filing accepted',
  REJECTED: 'Review reject code & correct',
  IN_CORRECTION: 'Apply corrections',
  CLOSED: 'Completed',
};

/** Review 3 Missing 04: what a return waits on, beside its next action and owner. */
const WAITING_ON: Record<TaxReturnRow['waitingOn'][number], string> = {
  DOCUMENTS: 'Missing documents',
  SIGNATURE: 'Signature pending',
  ERRORS: 'Open errors',
  AGENCY: 'Awaiting agency',
};

export function CompoundStatusPill({ row, todayDate }: { row: TaxReturnRow; todayDate?: string }) {
  const nextAction = NEXT_ACTIONS[row.workflowStatus] ?? 'Review details';
  // Review 3 Missing 04: the owner of the next step: the reviewer reviews, the preparer the rest.
  const reviewing = row.workflowStatus === 'READY_FOR_REVIEW';
  const owner = reviewing
    ? row.reviewer
      ? `Rev: ${shortName(row.reviewer)}`
      : 'No reviewer'
    : row.preparer
      ? `Prep: ${shortName(row.preparer)}`
      : row.reviewer
        ? `Rev: ${shortName(row.reviewer)}`
        : 'Unassigned';
  const isOverdue =
    !!row.estimate?.overdue ||
    (!!row.dueOn &&
      !!todayDate &&
      // Review 3 Correction-N1: an extension moves the deadline that counts, not the due date.
      (row.extendedDueOn ?? row.dueOn) < todayDate &&
      !['ACCEPTED', 'CLOSED'].includes(row.workflowStatus));
  const blocker =
    row.workflowStatus === 'REJECTED'
      ? 'Rejected by agency'
      : row.workflowStatus === 'WAITING_ON_CLIENT'
        ? 'Awaiting client'
        : row.workflowStatus === 'IN_CORRECTION'
          ? 'Errors need fix'
          : isOverdue
            ? 'Overdue'
            : null;

  return (
    <div className="flex flex-col items-start gap-1" data-testid={`compound-status-${row.id}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={row.workflowStatus} />
        {blocker ? (
          <span className="inline-flex items-center rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">
            {blocker}
          </span>
        ) : null}
        {row.archivedAt ? <span className="text-xs text-muted">Archived</span> : null}
      </div>
      {row.waitingOn.length ? (
        <div className="flex flex-wrap gap-1" data-testid="waiting-on">
          {row.waitingOn.map((w) => (
            <span
              key={w}
              className="inline-flex items-center rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-heading"
            >
              {WAITING_ON[w]}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
        <span className="font-medium text-text">{nextAction}</span>
        <span>•</span>
        <span
          className={
            owner === 'Unassigned' || owner === 'No reviewer'
              ? 'font-medium text-amber-700'
              : 'text-muted'
          }
        >
          {owner}
        </span>
      </div>
    </div>
  );
}

const QUEUE_PILLS: readonly {
  id: string;
  label: string;
  status?: TaxReturnWorkflowStatus;
}[] = [
  { id: 'all', label: 'All Returns' },
  { id: 'review', label: 'Ready for Review', status: 'READY_FOR_REVIEW' },
  { id: 'ready_to_file', label: 'Ready to File', status: 'READY_TO_FILE' },
  { id: 'due_soon', label: 'Due Soon' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'unassigned', label: 'Unassigned' },
];

/**
 * /tax-returns (Frame 1, Tax Returns Overview): one return dataset with tax-type tabs, KPI cards
 * that filter, the filters and table, Tax Season Progress, Quick Actions and Helpful Links.
 */
export function ReturnsScreen({
  view = RETURNS_VIEW,
  initialStatus = '',
  accepted: acceptedFromUrl = { from: '', to: '' },
  serviceId: serviceFromUrl = '',
  asOf: asOfFromUrl = '',
  fromDashboard = false,
}: {
  /** A workflow status, or IN_PROGRESS for the five in-progress ones (the dashboard's K4). */
  initialStatus?: string;
  /** Accepted between these days (the dashboard's Accepted Returns, K5). */
  accepted?: { from: string; to: string };
  /** One tax service's returns (D4, a dashboard service card). */
  serviceId?: string;
  /** The returns as they stood at the end of this day (a past period's card, Review 2 K4). */
  asOf?: string;
  fromDashboard?: boolean;
  /** The list's view from the address (RETURNS_VIEW's keys). */
  view?: typeof RETURNS_VIEW;
} = {}) {
  const manager = useManager();
  const members = useMembers();
  const [tab, setTab] = useState<TaxReturnTab>(() => {
    const t = TaxReturnTab.safeParse(view.tab);
    return t.success ? t.data : 'all';
  });
  const [year, setYear] = useState(/^\d{4}$/.test(view.year) ? view.year : '');
  const [formType, setFormType] = useState(view.formType);
  const [clientType, setClientType] = useState(view.clientType);
  const [status, setStatus] = useState(initialStatus);
  const [accepted, setAccepted] = useState(acceptedFromUrl);
  const [serviceId, setServiceId] = useState(serviceFromUrl);
  const [asOf, setAsOf] = useState(asOfFromUrl);
  const [assigned, setAssigned] = useState(view.assigned);
  const [search, setSearch] = useState(view.q);
  const [queue, setQueue] = useState(
    QUEUE_PILLS.some((q) => q.id === view.queue) ? view.queue : 'all',
  );
  const [more, setMore] = useState(false);
  const [range, setRange] = useState({
    from: /^\d{4}-\d{2}-\d{2}$/.test(view.updatedFrom) ? view.updatedFrom : '',
    to: /^\d{4}-\d{2}-\d{2}$/.test(view.updatedTo) ? view.updatedTo : '',
  });
  const [archived, setArchived] = useState(view.archived === '1');
  const [page, setPage] = useState(() => {
    const n = Number(view.page);
    return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
  });
  const [pageSize, setPageSize] = useState(() =>
    [10, 25, 50].includes(Number(view.size)) ? Number(view.size) : 10,
  );
  const [sort, setSort] = useState(() => ({
    id: view.sort in SORTS ? view.sort : 'updated',
    descending: view.desc !== '0',
  }));
  useEffect(() => {
    writeListQuery(
      {
        tab,
        year,
        formType,
        clientType,
        assigned,
        // Tax Returns Review 2 (F03): the Status filter too, so Back keeps it.
        status,
        q: search.trim(),
        archived: archived ? '1' : '',
        page: String(page),
        queue,
        sort: sort.id,
        desc: sort.descending ? '1' : '0',
        size: String(pageSize),
        updatedFrom: range.from,
        updatedTo: range.to,
      },
      RETURNS_VIEW,
    );
  }, [
    tab,
    year,
    formType,
    clientType,
    assigned,
    status,
    search,
    archived,
    page,
    queue,
    range,
    sort,
    pageSize,
  ]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<
    'create' | 'import' | 'bulk' | 'efile' | 'mailing' | 'bulk-assign'
  >();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const notice: Notice = (text, tone) => setMessage({ text, tone });
  const act = useAct(notice);
  const term = useDeferredValue(search.trim());

  const query: TaxReturnsQuery = {
    tab,
    ...(year ? { taxYear: Number(year) } : {}),
    ...(formType ? { formType } : {}),
    ...(clientType ? { clientType: clientType as ClientAccountType } : {}),
    ...(status === 'IN_PROGRESS'
      ? { workflowGroup: 'IN_PROGRESS' as const }
      : status
        ? { workflowStatus: status as TaxReturnWorkflowStatus }
        : {}),
    ...(accepted.from ? { acceptedFrom: accepted.from } : {}),
    ...(accepted.to ? { acceptedTo: accepted.to } : {}),
    ...(serviceId ? { serviceId } : {}),
    ...(asOf ? { asOf } : {}),
    ...(assigned ? { assignedUserId: assigned } : {}),
    ...(range.from ? { updatedFrom: range.from } : {}),
    ...(range.to ? { updatedTo: range.to } : {}),
    ...(queue === 'due_soon' || queue === 'overdue' || queue === 'unassigned' ? { queue } : {}),
    ...(archived ? { archived: true } : {}),
    ...(term.length >= 2 ? { search: term } : {}),
    sort: SORTS[sort.id] ?? 'updated',
    page,
    pageSize,
  };
  const list = useApiQuery([...TR_KEY, 'list', query], () => api.taxReturnWorkspace.list(query));
  // The season in progress: this spring's returns are last year's (a chosen year overrides it).
  const season = year ? Number(year) : thisYear - 1;
  const summary = useApiQuery([...TR_KEY, 'summary', season], () =>
    api.taxReturnWorkspace.summary({ taxYear: season }),
  );
  const s = summary.data;
  const [todayStr] = useState(() => today());
  // Review 3 Missing 04: the API filters the queues over every return; the pager counts them.
  const filteredRows = list.data?.items ?? [];

  const filtered = !!(
    queue !== 'all' ||
    serviceId ||
    year ||
    formType ||
    clientType ||
    status ||
    assigned ||
    search ||
    range.from ||
    range.to
  );
  const reset = () => {
    setQueue('all');
    setYear('');
    setFormType('');
    setClientType('');
    setStatus('');
    setAssigned('');
    setSearch('');
    setRange({ from: '', to: '' });
    setPage(1);
  };
  const filter =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
      setSelected([]);
    };

  // Review 2 (Print/Export List): a window opened after the export's await is blocked as a
  // pop-up, so nothing appeared. A link with the file's name downloads it instead.
  const exportList = async () => {
    const link = await act(
      () => api.taxReturnWorkspace.exportList({ ...query, page: 1 }),
      'Export ready.',
    );
    if (!link) return;
    const a = document.createElement('a');
    a.href = link.url;
    a.download = link.fileName;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  };
  const bulkArchive = async () => {
    const ids = selected;
    const done = await act(
      () => Promise.all(ids.map((id) => api.taxReturnWorkspace.archive(id))),
      `${ids.length} ${ids.length === 1 ? 'return' : 'returns'} archived.`,
    );
    if (done) setSelected([]);
  };
  const bulkRestore = async () => {
    const ids = selected;
    const done = await act(
      () => Promise.all(ids.map((id) => api.taxReturnWorkspace.restore(id))),
      `${ids.length} ${ids.length === 1 ? 'return' : 'returns'} restored, with ${ids.length === 1 ? 'its' : 'their'} history.`,
    );
    if (done) setSelected([]);
  };

  const columns: Column<TaxReturnRow>[] = [
    {
      id: 'client',
      label: 'Client Name',
      sortable: true,
      cell: (r) => (
        <span className="flex flex-col">
          {/* Review 3 F03: the return keeps the way back to this list as it is now. */}
          <OriginLink
            href={`/tax-returns/${r.id}`}
            data-testid="return-link"
            className="font-semibold text-heading hover:text-link hover:underline"
          >
            {r.client.name}
          </OriginLink>
          <span className="text-muted">
            {r.client.maskedId
              ? r.client.accountType === 'BUSINESS'
                ? `EIN: ${r.client.maskedId}`
                : r.client.maskedId
              : r.client.accountType === 'BUSINESS'
                ? 'EIN not on file'
                : 'SSN not on file'}
          </span>
        </span>
      ),
    },
    // Review 3 Missing 03: under 1536 px the year rides under the return type and Last Updated
    // steps aside, so Assigned To and the row actions show without scrolling sideways.
    {
      id: 'type',
      label: 'Return Type',
      cell: (r) => (
        <span className="flex flex-col">
          <ReturnKind row={r} />
          <span className="text-muted 2xl:hidden">Tax Year {r.taxYear}</span>
        </span>
      ),
    },
    {
      id: 'year',
      label: 'Tax Year',
      sortable: true,
      className: 'hidden 2xl:table-cell',
      cell: (r) => r.taxYear,
    },
    {
      id: 'due',
      label: 'Due Date',
      sortable: true,
      cell: (r) =>
        r.dueOn ? (
          <span className="flex flex-col">
            <span>{numericDay(r.dueOn)}</span>
            {r.extendedDueOn ? (
              <span className="text-xs text-muted">Ext. {numericDay(r.extendedDueOn)}</span>
            ) : null}
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'status',
      label: 'Status & Next Action',
      sortable: true,
      cell: (r) => <CompoundStatusPill row={r} todayDate={todayStr} />,
    },
    {
      id: 'assigned',
      label: 'Assigned To',
      cell: (r) =>
        r.preparer || r.reviewer ? (
          <span
            title={[
              r.preparer && `Preparer: ${r.preparer.name}`,
              r.reviewer && `Reviewer: ${r.reviewer.name}`,
            ]
              .filter(Boolean)
              .join('\n')}
          >
            {shortName(r.preparer ?? r.reviewer)}
          </span>
        ) : (
          <span className="text-muted">Unassigned</span>
        ),
    },
    {
      id: 'updated',
      label: 'Last Updated',
      sortable: true,
      className: 'hidden 2xl:table-cell',
      cell: (r) => numericDay(r.updatedAt),
    },
  ];

  const progress = s?.progress ?? [];
  const done = progress
    .filter((p) => p.workflowStatus === 'ACCEPTED' || p.workflowStatus === 'CLOSED')
    .reduce((n, p) => n + p.count, 0);
  const pct = s && s.total.value ? Math.round((done / s.total.value) * 100) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="tax-returns-page">
      {fromDashboard ? <BackToDashboard /> : null}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <Receipt weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
              Tax Returns
            </h1>
            <p className="text-base text-muted">
              Manage, track, and file all client tax returns in one place.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={outlined} onClick={() => setDialog('import')}>
            <UploadSimple aria-hidden weight="bold" className="size-5" /> Import Return
          </button>
          <button type="button" className={primary} onClick={() => setDialog('create')}>
            <PlusCircle aria-hidden weight="fill" className="size-6" /> Create New Return
          </button>
        </div>
      </header>
      {accepted.from || accepted.to ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="accepted-filter">
          <span className="text-muted">Accepted</span>
          <span className="font-semibold text-heading">
            {[accepted.from, accepted.to].filter(Boolean).map(dayText).join(' to ')}
          </span>
          <Button
            variant="ghost"
            aria-label="Clear the accepted dates"
            onClick={() => {
              setAccepted({ from: '', to: '' });
              setPage(1);
            }}
          >
            Clear
          </Button>
        </div>
      ) : null}
      {asOf ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="as-of-filter">
          <span className="text-muted">Status as it stood at the end of</span>
          <span className="font-semibold text-heading">{dayText(asOf)}</span>
          <Button
            variant="ghost"
            aria-label="Show each return's status today"
            onClick={() => {
              setAsOf('');
              setPage(1);
            }}
          >
            Show today
          </Button>
        </div>
      ) : null}
      {serviceId ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="service-filter">
          <span className="text-muted">
            One tax service&apos;s returns, as its dashboard card counts them
          </span>
          <Button
            variant="ghost"
            aria-label="Show every service's returns"
            onClick={() => {
              setServiceId('');
              setPage(1);
            }}
          >
            Show all
          </Button>
        </div>
      ) : null}
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}

      <div
        role="tablist"
        aria-label="Tax types"
        className="flex overflow-x-auto rounded-xl bg-surface p-1.5 shadow-md"
      >
        {TABS.map((t) => {
          const on = t.id === tab;
          const Glyph = TAB_ICON[t.id];
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => filter(setTab)(t.id)}
              className={`flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-base font-medium whitespace-nowrap ${on ? 'bg-action text-on-action' : 'text-heading hover:bg-canvas'}`}
            >
              <Glyph aria-hidden weight="fill" className={`size-6 ${on ? '' : 'text-action'}`} />
              {t.label}
            </button>
          );
        })}
      </div>

      {summary.isError ? (
        <p role="alert" className={quiet} data-testid="summary-error">
          The return counts are not available right now. Try again in a moment.
        </p>
      ) : null}
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="tr-kpis">
        {CARDS.map((c) => {
          const k = s?.[c.key];
          const trend = k ? trendOf(k.value, k.previous, c.badWhenUp) : undefined;
          const body = (
            <ReturnKpi
              icon={c.icon}
              tone={c.tone}
              value={k ? k.value : '—'}
              label={c.label}
              loading={summary.isPending}
              trend={trend}
            />
          );
          const on = c.status === null ? !status : c.status ? status === c.status : false;
          return (
            <li key={c.key}>
              {c.status !== undefined ? (
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`Show ${c.label}`}
                  className={`block w-full rounded-xl text-left ${on && c.status ? 'ring-2 ring-action' : ''}`}
                  onClick={() => filter(setStatus)(c.status ?? '')}
                >
                  {body}
                </button>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>

      <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1fr)_15rem]">
        <section className={`${card} flex min-w-0 flex-col gap-4 p-3`} aria-label="Returns">
          <div
            className="flex flex-wrap items-center gap-2 border-b border-divider pb-3"
            role="group"
            aria-label="Workflow queues"
            data-testid="workflow-queues"
          >
            <span className="text-xs font-semibold tracking-wider text-muted uppercase">
              Queue:
            </span>
            {QUEUE_PILLS.map((q) => {
              const on = queue === q.id;
              return (
                <button
                  key={q.id}
                  type="button"
                  data-testid={`queue-pill-${q.id}`}
                  aria-pressed={on}
                  onClick={() => {
                    setQueue(q.id);
                    setPage(1);
                    if (q.status) {
                      filter(setStatus)(q.status);
                    } else if (q.id === 'all') {
                      filter(setStatus)('');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    on
                      ? 'bg-action text-on-action shadow-xs'
                      : 'border border-divider bg-surface text-text hover:bg-canvas hover:text-heading'
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-end gap-2" data-testid="tr-filters">
            <div className="w-32">
              <Select
                label="Show"
                value={archived ? 'archived' : 'active'}
                onChange={(e) => filter(setArchived)(e.target.value === 'archived')}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'archived', label: 'Archived' },
                ]}
              />
            </div>
            <div className="w-32">
              <Select
                label="Tax Year"
                value={year}
                onChange={(e) => filter(setYear)(e.target.value)}
                options={[
                  { value: '', label: 'All Years' },
                  ...YEARS.map((y) => ({ value: y, label: y })),
                ]}
              />
            </div>
            <div className="w-32">
              <Select
                label="Return Type"
                value={formType}
                onChange={(e) => filter(setFormType)(e.target.value)}
                options={[
                  { value: '', label: 'All Types' },
                  ...FORM_TYPES.map((f) => ({ value: f.value, label: f.value })),
                ]}
              />
            </div>
            <div className="w-32">
              <Select
                label="Client Type"
                value={clientType}
                onChange={(e) => filter(setClientType)(e.target.value)}
                options={[
                  { value: '', label: 'All Clients' },
                  { value: 'INDIVIDUAL', label: 'Individual' },
                  { value: 'BUSINESS', label: 'Business' },
                ]}
              />
            </div>
            <div className="w-36">
              <Select
                label="Status"
                value={status}
                onChange={(e) => filter(setStatus)(e.target.value)}
                options={[
                  { value: '', label: 'All Statuses' },
                  { value: 'IN_PROGRESS', label: 'In Progress (all)' },
                  ...STATUS_ORDER.map((v) => ({ value: v, label: STATUS_LABEL[v] })),
                ]}
              />
            </div>
            <div className="w-32">
              <Select
                label="Assigned Staff"
                value={assigned}
                onChange={(e) => filter(setAssigned)(e.target.value)}
                options={[{ value: '', label: 'All Staff' }, ...members]}
              />
            </div>
            <div className="min-w-48 flex-1">
              <SearchField
                label="Search returns"
                placeholder="Search by client name, SSN/EIN last 4, or return ID…"
                minWidth="10rem"
                value={search}
                onChange={(e) => filter(setSearch)(e.target.value)}
              />
            </div>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-divider bg-canvas px-3 text-sm font-medium text-heading hover:bg-accent-soft"
            >
              <Funnel aria-hidden weight="fill" className="size-4 text-action" /> Filters
            </button>
            <button
              type="button"
              onClick={reset}
              disabled={!filtered}
              className="min-h-10 px-1 text-sm font-medium text-danger hover:underline disabled:text-muted disabled:no-underline"
            >
              Clear
            </button>
          </div>
          {more ? (
            <div
              className="flex flex-wrap items-end gap-4 rounded-lg bg-canvas p-3"
              data-testid="more-filters"
            >
              <DateRangePicker
                label="Last updated"
                value={range}
                onChange={(v) => filter(setRange)(v)}
              />
            </div>
          ) : null}
          {archived ? (
            // Octavia's TX-F34: archived returns are found here and restored from their row menu
            // or the bulk bar. They stay out of the cards and Tax Season Progress.
            <p className={quiet} data-testid="archived-view">
              Archived returns keep their history, documents and filings, and are not counted in the
              cards above. Restore a return to bring it back to the active lists.
            </p>
          ) : null}
          {selected.length ? (
            <BulkBar
              count={selected.length}
              noun="returns"
              actions={
                archived
                  ? [
                      {
                        label: 'Restore',
                        icon: ArrowCounterClockwise,
                        onClick: () => void bulkRestore(),
                      },
                    ]
                  : [
                      {
                        label: 'Assign Staff',
                        icon: UserSwitch,
                        onClick: () => setDialog('bulk-assign'),
                      },
                      { label: 'Archive', icon: Archive, onClick: () => void bulkArchive() },
                    ]
              }
            />
          ) : null}
          {list.isError ? (
            <p role="alert" className={quiet} data-testid="list-error">
              Tax returns are not available right now. {errorMessage(list.error, TR_ERRORS)}
            </p>
          ) : (
            <Table
              dense
              caption="Tax returns"
              rows={filteredRows}
              columns={columns}
              rowKey={(r) => r.id}
              loading={list.isPending}
              noun="returns"
              pageSize={pageSize}
              pageSizes={[10, 25, 50]}
              onPageSize={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              selection={{ selected, onChange: setSelected }}
              rowActions={(r) => <ReturnMenu row={r} onNotice={notice} />}
              stickyActions
              server={{
                page,
                total: list.data?.total ?? 0,
                hasNext: page * pageSize < (list.data?.total ?? 0),
                hasPrevious: page > 1,
                onNext: () => setPage(page + 1),
                onPrevious: () => setPage(page - 1),
                onPage: setPage,
                sort,
                onSort: (next) => {
                  setSort(next);
                  setPage(1);
                },
              }}
              emptyTitle={
                filtered || tab !== 'all'
                  ? 'No returns match'
                  : archived
                    ? 'No archived returns'
                    : 'No tax returns yet'
              }
              emptyText={
                filtered || tab !== 'all'
                  ? 'Try another tab, or clear the filters.'
                  : archived
                    ? 'A return you archive is listed here until you restore it.'
                    : 'Create a client’s first return to start tracking it here.'
              }
              emptyAction={
                archived && !filtered ? (
                  <button
                    type="button"
                    className={outlined}
                    onClick={() => filter(setArchived)(false)}
                  >
                    Show Active Returns
                  </button>
                ) : filtered ? (
                  <button type="button" className={outlined} onClick={reset}>
                    Clear Filters
                  </button>
                ) : (
                  <button type="button" className={primary} onClick={() => setDialog('create')}>
                    <PlusCircle aria-hidden weight="fill" className="size-5" /> Create New Return
                  </button>
                )
              }
            />
          )}
        </section>

        {/* Missing 03: beside the table only from 1536 px; under it, a row of cards below it. */}
        <aside className="grid min-w-0 content-start gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-1">
          <section
            className={`${card} p-4`}
            aria-label="Tax season progress"
            data-testid="season-progress"
          >
            {/* Review 3 Missing 02: the chart is one tax year's; it says which, and says so when
                the list beside it shows every year. */}
            <h2 className="mb-1 text-lg font-bold text-heading">
              Tax Season Progress (Tax Year {season})
            </h2>
            <p className="mb-3 text-xs text-muted" data-testid="season-scope">
              {year
                ? `Returns for tax year ${season}, as in the list.`
                : `Returns for tax year ${season} only. The list shows every year; choosing a status here shows that year.`}
            </p>
            {summary.isError ? (
              <p className={quiet}>Not available right now.</p>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <DonutChart
                  size="sm"
                  legend={false}
                  label="Returns by status"
                  centerValue={`${pct}%`}
                  centerLabel="Completed"
                  segments={progress.map((p) => ({
                    label: STATUS_LABEL[p.workflowStatus],
                    value: p.count,
                    tone: STATUS_CHART[p.workflowStatus],
                  }))}
                  emptyText="No returns for this year yet"
                />
                {progress.length ? (
                  <ul className="flex w-full flex-col gap-1 text-sm">
                    {STATUS_ORDER.filter((st) => progress.some((p) => p.workflowStatus === st)).map(
                      (st) => (
                        <li key={st}>
                          <button
                            type="button"
                            onClick={() => {
                              // The chart's count is the season's: the list follows it to that year.
                              setYear(String(season));
                              filter(setStatus)(st);
                            }}
                            className="flex w-full items-center gap-2 rounded px-1 text-left hover:bg-canvas"
                          >
                            <span
                              aria-hidden
                              className={`size-3 shrink-0 rounded-full ${DOT[STATUS_CHART[st]]}`}
                            />
                            <span className="flex-1 text-text">{STATUS_LABEL[st]}</span>
                            <span className="font-semibold text-heading">
                              {progress.find((p) => p.workflowStatus === st)?.count}
                            </span>
                          </button>
                        </li>
                      ),
                    )}
                  </ul>
                ) : null}
              </div>
            )}
          </section>

          <section className={`${card} p-4`} aria-label="Quick actions" data-testid="quick-actions">
            <h2 className="mb-2 text-lg font-bold text-heading">Quick Actions</h2>
            <ul className="flex flex-col">
              {[
                { label: 'Create New Return', icon: PlusSquare, on: () => setDialog('create') },
                { label: 'Import Return', icon: UploadSimple, on: () => setDialog('import') },
                { label: 'Bulk Upload Returns', icon: FileArrowUp, on: () => setDialog('bulk') },
                { label: 'Generate E-File Reports', icon: FileText, on: () => setDialog('efile') },
                // TX-F27: every paper filing, with the date mailed, tracking and status.
                { label: 'Mailing Report', icon: EnvelopeSimple, on: () => setDialog('mailing') },
                { label: 'Archived Returns', icon: Archive, on: () => filter(setArchived)(true) },
                ...(manager
                  ? [{ label: 'Print / Export List', icon: Printer, on: () => void exportList() }]
                  : []),
              ].map((a) => (
                <li key={a.label}>
                  <button
                    type="button"
                    onClick={a.on}
                    className="flex min-h-9 w-full items-center gap-3 rounded px-1 text-left text-sm text-text hover:bg-canvas hover:text-link"
                  >
                    <a.icon aria-hidden weight="fill" className="size-5 text-action" />
                    {a.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className={`${card} p-4`} aria-label="Helpful links" data-testid="helpful-links">
            <h2 className="mb-2 text-lg font-bold text-heading">Helpful Links</h2>
            <ul className="flex flex-col gap-1.5 text-sm">
              {HELPFUL_LINKS.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    {...(l.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                    className={`flex items-center gap-3 ${linkText} text-text`}
                  >
                    <ArrowSquareOut aria-hidden weight="bold" className="size-5 text-action" />
                    {l.label}
                    {l.external ? <span className="sr-only"> (opens in a new tab)</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      {dialog === 'create' ? <CreateReturnDialog onClose={() => setDialog(undefined)} /> : null}
      {dialog === 'import' || dialog === 'bulk' ? (
        <ImportDialog bulk={dialog === 'bulk'} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'efile' ? (
        <EfileReportDialog
          year={year || (s ? String(s.taxYear) : '')}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === 'mailing' ? (
        <MailingReportDialog
          year={year || (s ? String(s.taxYear) : '')}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === 'bulk-assign' ? (
        <BulkAssignDialog
          ids={selected}
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setSelected([]);
            setDialog(undefined);
          }}
          onNotice={notice}
        />
      ) : null}
    </div>
  );
}

/**
 * One KPI card of the design's row of seven: the kit's tile tones in a narrower card than KpiCard
 * (value, label, then the change and "vs last month").
 */
function ReturnKpi({
  icon: Glyph,
  tone,
  value,
  label,
  loading,
  trend,
}: {
  icon: Icon;
  tone: TileTone;
  value: number | string;
  label: string;
  loading: boolean;
  trend: KpiTrend | undefined;
}) {
  const colour =
    trend?.direction === 'flat' ? 'text-muted' : trend?.good ? 'text-success' : 'text-danger';
  return (
    <div className="flex h-full items-center gap-2.5 rounded-xl bg-surface px-3 py-3 shadow-md">
      <span
        aria-hidden
        className={`flex size-10 shrink-0 items-center justify-center rounded-full ${tileTones[tone]}`}
      >
        <Glyph weight="fill" className="size-5" />
      </span>
      <span className="flex min-w-0 flex-col">
        {loading ? (
          <Skeleton className="h-7 w-10" />
        ) : (
          <span className="text-2xl leading-tight font-bold text-heading">{value}</span>
        )}
        <span className="text-xs leading-tight text-muted">{label}</span>
        {trend ? (
          <span className="mt-1 text-xs">
            <span className={`inline-flex items-center gap-0.5 font-semibold ${colour}`}>
              {trend.direction === 'up' ? (
                <ArrowUp aria-label="Up" weight="bold" className="size-3" />
              ) : trend.direction === 'down' ? (
                <ArrowDown aria-label="Down" weight="bold" className="size-3" />
              ) : null}
              {trend.text}
            </span>{' '}
            <span className="text-muted">vs last month</span>
          </span>
        ) : null}
      </span>
    </div>
  );
}

const DOT: Record<string, string> = {
  green: 'bg-chart-green',
  blue: 'bg-chart-blue',
  yellow: 'bg-chart-yellow',
  grey: 'bg-chart-grey',
  red: 'bg-chart-red',
  purple: 'bg-purple',
  navy: 'bg-heading',
};

/**
 * Helpful Links: places in Firmivra and public agency sites, the same for every firm (the guide
 * asks for firm-configured links; no table holds them yet).
 */
const HELPFUL_LINKS = [
  { label: 'Filing Deadlines (Compliance)', href: '/compliance', external: false },
  { label: 'Client Document Checklist', href: '/templates', external: false },
  {
    label: 'Common Tax Forms (IRS)',
    href: 'https://www.irs.gov/forms-instructions',
    external: true,
  },
  { label: 'IRS Tax Information', href: 'https://www.irs.gov', external: true },
  { label: 'State Tax Agencies', href: 'https://www.taxadmin.org/fta-members', external: true },
];

const csvCell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

const PAPER_STATUS: Record<string, string> = {
  NOT_FILED: 'Not mailed yet',
  PAPER_FILED: 'Mailed',
  TRANSMITTED: 'Transmitted',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
};

/** TX-F27: the Mailing Report, one row per paper filing of the year, with Download CSV. */
function MailingReportDialog({ year, onClose }: { year: string; onClose: () => void }) {
  const report = useApiQuery([...TR_KEY, 'mailing', year], () =>
    api.taxReturnWorkspace.mailingReport(year ? { taxYear: Number(year) } : {}),
  );
  const r = report.data;
  const csv = r
    ? [
        ['Client', 'Return', 'Jurisdiction', 'Date mailed', 'Tracking number', 'Status'],
        ...r.rows.map((x) => [
          x.clientName,
          x.filingType === 'BUSINESS' ? 'Business' : 'Individual',
          x.jurisdiction === 'US' ? 'Federal' : x.jurisdiction,
          x.paperFiledOn ?? '',
          x.mailTrackingNumber ?? '',
          PAPER_STATUS[x.status] ?? x.status,
        ]),
      ]
        // Quoted, and a leading = + - @ made plain text, so a spreadsheet never runs it.
        .map((row) => row.map(csvCell).join(','))
        .join('\r\n')
    : '';
  return (
    <Modal
      open
      title={`Mailing Report${r ? ` (${r.taxYear})` : ''}`}
      subtitle="Paper filings: the date each return was mailed, its tracking number and status"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4" data-testid="mailing-report">
        {report.isError ? (
          <p role="alert" className={quiet}>
            The report is not available right now. Try again in a moment.
          </p>
        ) : report.isPending ? (
          <p className={quiet}>Loading…</p>
        ) : !r || r.rows.length === 0 ? (
          <p className={quiet}>No paper filings for this year.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Paper filings</caption>
                <thead className="bg-table-head">
                  <tr>
                    {['Client', 'Jurisdiction', 'Date Mailed', 'Tracking Number', 'Status'].map(
                      (h) => (
                        <th key={h} scope="col" className="px-2 py-2 font-medium">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr
                      key={`${x.taxReturnId}-${x.jurisdiction}`}
                      className="border-b border-divider"
                    >
                      <td className="px-2 py-2">
                        <Link
                          href={`/tax-returns/${x.taxReturnId}/review#efile`}
                          className={linkText}
                        >
                          {x.clientName}
                        </Link>
                      </td>
                      <td className="px-2">
                        {x.jurisdiction === 'US' ? 'Federal' : x.jurisdiction}
                      </td>
                      <td className="px-2">{x.paperFiledOn ? numericDay(x.paperFiledOn) : '—'}</td>
                      <td className="px-2">{x.mailTrackingNumber ?? '—'}</td>
                      <td className="px-2">{PAPER_STATUS[x.status] ?? x.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csv}`)}`}
              download={`mailing-report-${r.taxYear}.csv`}
              className={`${linkText} text-sm font-medium`}
            >
              Download CSV
            </a>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Generate E-File Reports: transmissions by jurisdiction and the open rejections. */
function EfileReportDialog({ year, onClose }: { year: string; onClose: () => void }) {
  const report = useApiQuery([...TR_KEY, 'efile', year], () =>
    api.taxReturnWorkspace.efileReport(year ? { taxYear: Number(year) } : {}),
  );
  const r = report.data;
  return (
    <Modal
      open
      title={`E-File Report${r ? ` (${r.taxYear})` : ''}`}
      subtitle="Transmissions, acknowledgments and rejections by jurisdiction"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4" data-testid="efile-report">
        {report.isError ? (
          <p role="alert" className={quiet}>
            The report is not available right now. Try again in a moment.
          </p>
        ) : report.isPending ? (
          <p className={quiet}>Loading…</p>
        ) : !r || r.byJurisdiction.length === 0 ? (
          <p className={quiet}>No filings recorded for this year yet.</p>
        ) : (
          <>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Filings by jurisdiction</caption>
              <thead className="bg-table-head">
                <tr>
                  {[
                    'Jurisdiction',
                    'Not Filed',
                    'Transmitted',
                    'Accepted',
                    'Rejected',
                    'Paper',
                  ].map((h) => (
                    <th key={h} scope="col" className="px-2 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.byJurisdiction.map((j) => (
                  <tr key={j.jurisdiction} className="border-b border-divider">
                    <th scope="row" className="px-2 py-2 font-medium">
                      {j.jurisdiction === 'US' ? 'Federal' : j.jurisdiction}
                    </th>
                    <td className="px-2">{j.notFiled}</td>
                    <td className="px-2">{j.transmitted}</td>
                    <td className="px-2">{j.accepted}</td>
                    <td className="px-2">{j.rejected}</td>
                    <td className="px-2">{j.paperFiled}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div>
              <h3 className="mb-1 font-semibold text-heading">Open Rejections</h3>
              {r.rejections.length === 0 ? (
                <p className={quiet}>No open rejections.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-divider text-sm">
                  {r.rejections.map((x) => (
                    <li
                      key={`${x.taxReturnId}-${x.jurisdiction}`}
                      className="flex flex-wrap justify-between gap-2 py-2"
                    >
                      <Link
                        href={`/tax-returns/${x.taxReturnId}/review#efile`}
                        className={linkText}
                      >
                        {x.clientName}
                      </Link>
                      <span className="text-muted">
                        {x.jurisdiction === 'US' ? 'Federal' : x.jurisdiction} ·{' '}
                        {x.rejectCode ?? 'No code'} · {numericDay(x.acknowledgedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Assign Staff for the selected returns: the same preparer and reviewer on each. */
function BulkAssignDialog({
  ids,
  onClose,
  onDone,
  onNotice,
}: {
  ids: string[];
  onClose: () => void;
  onDone: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const members = useMembers();
  const [preparer, setPreparer] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const done = await act(
      () =>
        Promise.all(
          ids.map((id) =>
            api.taxReturnWorkspace.updateDetails(id, {
              ...(preparer ? { preparerUserId: preparer } : {}),
              ...(reviewer ? { reviewerUserId: reviewer } : {}),
            }),
          ),
        ),
      `${ids.length} ${ids.length === 1 ? 'return' : 'returns'} assigned.`,
    );
    setBusy(false);
    if (done) onDone();
  };
  return (
    <Dialog
      title="Assign Staff"
      subtitle={`${ids.length} selected ${ids.length === 1 ? 'return' : 'returns'}`}
      confirm="Assign"
      busy={busy}
      disabled={!preparer && !reviewer}
      onConfirm={() => void save()}
      onClose={onClose}
      testId="bulk-assign-dialog"
    >
      <Select
        label="Preparer"
        value={preparer}
        onChange={(e) => setPreparer(e.target.value)}
        options={[{ value: '', label: 'Keep as is' }, ...members]}
      />
      <Select
        label="Reviewer"
        value={reviewer}
        onChange={(e) => setReviewer(e.target.value)}
        options={[{ value: '', label: 'Keep as is' }, ...members]}
      />
    </Dialog>
  );
}
