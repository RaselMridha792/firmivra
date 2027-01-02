'use client';

import type { AuditEntry } from '@firmivra/types';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChip,
  Table,
  type Column,
} from '@firmivra/ui';
import { DownloadSimple, ShieldCheck } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { TEAM } from '../../../setup/_components/shared';
import { PageState } from '../../../../../components/page-state';
import { RequireRole } from '../../../../../components/require-role';
import { api } from '../../../../../lib/api';
import { errorCode } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import { exportFailure, saveFile } from '../../../../../lib/save-file';
import {
  AuditLogFilters,
  addressView,
  type AuditFilters,
  type AuditView,
  viewAddress,
} from './audit-filters';
import { detailLines, exportCountText, outcomeValue } from './audit-details';
import { recordHref } from './audit-links';
import { dayIn, intervalText, PRESETS, when } from './audit-time';

/**
 * "System" for automated events; Firmivra Support as it is, never a person; a Firm Sign signer by
 * the name on the request once verified, or "Unverified visitor" before that (AL-R01).
 */
function who(entry: AuditEntry) {
  if (!entry.actor) return 'System';
  if (entry.actor.kind === 'CLIENT') return `${entry.actor.name} (client)`;
  if (entry.actor.kind === 'SIGNER') return `${entry.actor.name} (signer)`;
  return entry.actor.name;
}

/** AL-R05: an entry's outcome in words. */
const OUTCOME = { COMPLETED: 'Completed', DENIED: 'Denied', FAILED: 'Failed' } as const;

/** Where the page cursors of a read are kept, so coming back to the log keeps its page. */
const PAGES_KEY = 'fv-audit-log-pages';

function savedCursors(address: string): string[] {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(PAGES_KEY) ?? 'null') as {
      address?: unknown;
      cursors?: unknown;
    } | null;
    return saved?.address === address &&
      Array.isArray(saved.cursors) &&
      saved.cursors.every((c) => typeof c === 'string')
      ? (saved.cursors as string[])
      : [];
  } catch {
    return [];
  }
}

/** The quick views above the log: each is an action prefix the API filters by. */
const AREAS = [
  { prefix: '', label: 'All activity' },
  { prefix: 'auth.', label: 'Sign-ins' },
  { prefix: 'client.', label: 'Clients' },
  { prefix: 'client_account.', label: 'Portal accounts' },
  { prefix: 'document.', label: 'Documents' },
  { prefix: 'appointment.', label: 'Appointments' },
  { prefix: 'invoice.', label: 'Invoices' },
  { prefix: 'membership.', label: 'Team' },
  { prefix: 'staff.', label: 'Staff access' },
  { prefix: 'role.', label: 'Roles & permissions' },
  // Templates M20: a template's changes and each use of it (message_template.used).
  { prefix: 'message_template.', label: 'Templates' },
  // Audit Log Review 2, M02b: refused exports, permission and settings changes.
  { prefix: 'access.', label: 'Denied access' },
] as const;

/** "client_account.approved" → "Client account approved": the code stays beside it. */
const actionText = (action: string) => {
  const words = action.replace(/[._]/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Metadata holds ids, flags and changed values (the API never records secrets or document
 * content); a change reads "old → new" (R03c).
 */
function Details({ entry }: { entry: AuditEntry }) {
  const metadata = detailLines(entry.metadata);
  // AL-R05: opened and closed in place, so the filters, the page and the scroll stay.
  return (
    <details className="min-w-0 max-w-full" data-testid="audit-details">
      <summary className="cursor-pointer text-link">Details</summary>
      <dl className="mt-2 grid min-w-0 gap-2 text-xs md:gap-1">
        <div className="grid min-w-0 gap-1 sm:flex sm:flex-wrap">
          <dt className="text-muted">Outcome:</dt>
          <dd data-testid="audit-outcome" className="min-w-0 font-medium text-heading">
            {OUTCOME[outcomeValue(entry.action, entry.outcome)]}
          </dd>
        </div>
        {metadata.length ? (
          metadata.map(({ key, value }) => (
            <div key={`${key}-${value}`} className="grid min-w-0 gap-1 sm:flex sm:flex-wrap">
              <dt className="wrap-anywhere text-muted">{key}:</dt>
              <dd className="min-w-0 wrap-anywhere">{value}</dd>
            </div>
          ))
        ) : (
          <p className="text-muted">No details recorded.</p>
        )}
        <div className="grid min-w-0 gap-1 sm:flex sm:flex-wrap">
          <dt className="text-muted">Request:</dt>
          <dd className="min-w-0 wrap-anywhere">{entry.requestId ?? '—'}</dd>
        </div>
      </dl>
      <RecordLink entity={entry.entity} />
    </details>
  );
}

function RecordLink({ entity }: { entity: AuditEntry['entity'] }) {
  // AL-R02: only where the API says this reader may open the record.
  const href = recordHref(entity);
  if (!href) return null;
  return (
    <Link href={href} data-testid="audit-record-link" className="mt-1 block text-sm text-link">
      Open {entity.type.replace(/_/g, ' ')}
    </Link>
  );
}

const columnsIn = (timeZone: string | undefined): Column<AuditEntry>[] => [
  {
    id: 'at',
    label: 'When',
    cell: (entry) => (
      <time dateTime={entry.at} className="whitespace-nowrap">
        {when(entry.at, timeZone)}
      </time>
    ),
  },
  {
    id: 'who',
    label: 'Who',
    cell: (entry) => (
      <span className="flex min-w-0 items-center gap-2">
        <Avatar name={entry.actor?.name ?? 'System'} size="sm" />
        <span className="min-w-0 wrap-anywhere">{who(entry)}</span>
      </span>
    ),
  },
  {
    id: 'action',
    label: 'Action',
    cell: (entry) => (
      <span className="block min-w-0">
        <span className="flex flex-wrap items-center gap-2 font-medium text-heading">
          {actionText(entry.action)}
          {/* M02b: a refused request or a recorded failure says so. */}
          {outcomeValue(entry.action, entry.outcome) !== 'COMPLETED' ? (
            <Badge tone="danger">{OUTCOME[outcomeValue(entry.action, entry.outcome)]}</Badge>
          ) : null}
        </span>
        <span className="block font-mono text-xs text-muted">{entry.action}</span>
      </span>
    ),
  },
  {
    id: 'record',
    label: 'Record',
    cell: (entry) => (
      <>
        {/* M01a: the record's current name, or "Deleted <type>" when it is gone. */}
        {entry.entity.name ? (
          <span
            data-testid="audit-record-name"
            className={`block wrap-anywhere ${entry.entity.deleted ? 'text-muted italic' : 'font-medium text-heading'}`}
          >
            {entry.entity.name}
          </span>
        ) : null}
        {/* M01b: the record's own page, which checks the viewer's access. */}
        <RecordLink entity={entry.entity} />
        <span className="block">{entry.entity.type}</span>
        {entry.entity.id ? (
          <span className="block break-all text-xs text-muted">{entry.entity.id}</span>
        ) : null}
      </>
    ),
  },
  { id: 'ip', label: 'IP', cell: (entry) => entry.ip ?? '—' },
  { id: 'details', label: 'Details', cell: (entry) => <Details entry={entry} /> },
];

/**
 * The firm's audit log, newest first, 50 rows a page, for the Owner and Admins. Staff get 403
 * from the API and see the no-permission state. Read-only: nothing here changes the log.
 */
export function AuditLogScreen() {
  // AL-R05: the filters live in the address (a link can open the log already filtered, CD-F15),
  // so leaving for a record and coming back keeps them, with the page.
  const params = useSearchParams();
  const router = useRouter();
  const [view, setView] = useState<AuditView>(() => addressView(params));
  const filters = view.filters;
  const address = viewAddress(view);
  // The cursors of the pages after the first, so Previous can step back.
  const [cursors, setCursors] = useState<string[]>(() =>
    typeof window === 'undefined' ? [] : savedCursors(address),
  );
  useEffect(() => {
    window.sessionStorage.setItem(PAGES_KEY, JSON.stringify({ address, cursors }));
  }, [address, cursors]);
  const cursor = cursors.at(-1);
  const query = { ...filters, ...(cursor ? { cursor } : {}) };
  const log = useApiQuery(['audit-log', query], () => api.auditLog.list(query));
  // A kept page is signed for its reader: after someone else signs in in this tab the API refuses
  // it, and the log opens on its first page instead of an error.
  if (cursors.length > 0 && errorCode(log.error) === 'VALIDATION_FAILED') setCursors([]);
  const area = filters.action ?? '';
  const timeZone = useFirmTimeZone();
  const columns = columnsIn(timeZone);
  // A client chosen before a reload (or in a shared link) is named by the log's own answer, never
  // by opening the client record, which would write a client.viewed entry into this log.
  const clientName = view.clientName ?? log.data?.client?.name;
  const team = useApiQuery(TEAM, () => api.team.list());
  const actorName = team.data?.find((m) => m.user.id === filters.actorUserId)?.user.name;
  const show = (next: AuditView) => {
    setView(next);
    setCursors([]);
    router.replace(`/audit-log${viewAddress(next)}`, { scroll: false });
  };
  // R02a: the export downloads through the session (an expired access cookie is refreshed, not
  // shown as raw JSON); it says how many entries it saved, or why it failed.
  const exporter = useApiMutation((f: AuditFilters) => api.auditLog.export(f));
  const [exported, setExported] = useState<{ entries: number; total?: number } | null>(null);
  const runExport = () => {
    setExported(null);
    exporter.mutate(filters, {
      onSuccess: (file) => {
        saveFile(file);
        setExported({
          entries: file.entries,
          ...(log.data?.total !== undefined ? { total: log.data.total } : {}),
        });
      },
    });
  };
  const retention = log.data?.retention ?? null;

  // AL-R05: the filters in force, each removable.
  const without = (...keys: (keyof AuditFilters)[]): AuditView => {
    const next = { ...filters };
    for (const key of keys) delete next[key];
    return {
      filters: next,
      ...(next.from && view.range ? { range: view.range } : {}),
      ...(next.clientId && view.clientName ? { clientName: view.clientName } : {}),
    };
  };
  const preset = PRESETS.find((p) => p.id === view.range)?.label;
  const chips: { key: string; label: string; next: AuditView }[] = [
    ...(filters.from && filters.to && timeZone
      ? [
          {
            key: 'dates',
            label: `Date: ${preset ? `${preset}, ` : ''}${intervalText(dayIn(filters.from, timeZone), dayIn(filters.to, timeZone))}`,
            next: without('from', 'to'),
          },
        ]
      : []),
    ...(filters.actorUserId
      ? [
          {
            key: 'actor',
            label: `Employee / Actor: ${actorName ?? '…'}`,
            next: without('actorUserId'),
          },
        ]
      : []),
    ...(filters.clientId
      ? [{ key: 'client', label: `Client: ${clientName ?? '…'}`, next: without('clientId') }]
      : []),
    ...(filters.action
      ? [{ key: 'action', label: `Action: ${filters.action}`, next: without('action') }]
      : []),
    ...(filters.entityType
      ? [
          {
            key: 'type',
            label: `Record type: ${filters.entityType}`,
            next: without('entityType'),
          },
        ]
      : []),
    ...(filters.entityId
      ? [{ key: 'id', label: `Record id: ${filters.entityId}`, next: without('entityId') }]
      : []),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex min-w-0 flex-wrap items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
        >
          <ShieldCheck weight="fill" className="size-10" />
        </span>
        {/* Wide enough to read; on a phone the export button wraps below instead of squeezing it. */}
        <div className="min-w-0 grow basis-48">
          <h1
            data-testid="page-title"
            className="font-display text-3xl font-bold text-heading sm:text-4xl"
          >
            Audit log
          </h1>
          <p className="text-base text-muted">
            Who did what in your firm, newest first. Entries can&apos;t be changed or removed.
          </p>
        </div>
        <RequireRole roles={['OWNER', 'ADMIN']}>
          {/* The filters shown, every page of them, as CSV (the export itself is logged). */}
          <button
            type="button"
            onClick={runExport}
            disabled={exporter.isPending || log.isFetching}
            data-testid="audit-export"
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-action px-4 text-sm font-semibold text-action hover:bg-folder-surface disabled:opacity-60 sm:ml-auto"
          >
            <DownloadSimple aria-hidden weight="bold" className="size-5" />
            {exporter.isPending ? 'Exporting…' : 'Export filtered results'}
          </button>
        </RequireRole>
      </header>
      <RequireRole roles={['OWNER', 'ADMIN']}>
        {exporter.error ? (
          <p role="alert" data-testid="audit-export-result" className="text-sm text-danger">
            {exportFailure(exporter.error)}
          </p>
        ) : exported !== null ? (
          <p role="status" data-testid="audit-export-result" className="text-sm text-success">
            {exportCountText(exported.entries, exported.total)}
          </p>
        ) : null}
        <nav aria-label="Audit log areas" className="flex flex-wrap gap-2">
          {AREAS.map((a) => (
            <button
              key={a.label}
              type="button"
              aria-pressed={area === a.prefix}
              onClick={() => {
                const { action: _drop, ...rest } = filters;
                show({
                  ...view,
                  filters: a.prefix ? { ...rest, action: a.prefix } : rest,
                });
              }}
              className={`min-h-9 rounded-full border px-4 text-sm font-medium ${area === a.prefix ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-text hover:bg-canvas'}`}
            >
              {a.label}
            </button>
          ))}
        </nav>
        {/* Outside the page state, so the typed filters stay while a page loads. */}
        <Card>
          <AuditLogFilters
            // A new view (a chip removed, an area chosen) starts it afresh.
            // The days of a range need the zone: it starts afresh when the zone arrives.
            key={`${address}|${filters.from ? (timeZone ?? '') : ''}`}
            view={{ ...view, ...(clientName ? { clientName } : {}) }}
            timeZone={timeZone}
            retention={retention}
            onApply={show}
          />
        </Card>
        <div className="flex min-w-0 flex-wrap items-center gap-2" aria-live="polite">
          {log.data?.total !== undefined ? (
            <p data-testid="audit-total" className="text-sm font-semibold text-heading">
              {`${log.data.total.toLocaleString('en-US')} matching ${log.data.total === 1 ? 'entry' : 'entries'}`}
            </p>
          ) : log.isPending ? (
            <p data-testid="audit-total" className="text-sm font-semibold text-heading">
              Counting entries…
            </p>
          ) : null}
          {chips.length ? (
            <ul aria-label="Active filters" className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <li key={c.key} data-testid="audit-active-filter">
                  <FilterChip label={c.label} onRemove={() => show(c.next)} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </RequireRole>
      <PageState query={log}>
        {(page) => {
          const controls = {
            page: cursors.length + 1,
            hasPrevious: cursors.length > 0,
            hasNext: page.nextCursor !== null,
            onPrevious: () => setCursors(cursors.slice(0, -1)),
            onNext: () => page.nextCursor && setCursors([...cursors, page.nextCursor]),
            onSort: () => undefined,
          };
          if (!page.items.length)
            return <EmptyState title="No entries" description="Nothing matches these filters." />;
          return (
            <>
              <section
                className="space-y-4 xl:hidden"
                aria-label="Audit log entries"
                data-testid="audit-mobile-cards"
              >
                {page.items.map((entry) => (
                  <Card
                    key={entry.id}
                    className="min-w-0 space-y-4"
                    data-testid="audit-mobile-entry"
                  >
                    <dl className="min-w-0 space-y-3">
                      {columns
                        .filter((column) => column.id !== 'details')
                        .map((column) => (
                          <div key={column.id} className="min-w-0 space-y-1">
                            <dt className="text-sm text-muted">{column.label}</dt>
                            <dd className="min-w-0 wrap-anywhere [&_time]:whitespace-normal">
                              {column.cell(entry)}
                            </dd>
                          </div>
                        ))}
                    </dl>
                    <Details entry={entry} />
                  </Card>
                ))}
                <nav aria-label="Audit log pages" className="grid grid-cols-2 gap-3">
                  <Button
                    variant="secondary"
                    disabled={!controls.hasPrevious}
                    onClick={controls.onPrevious}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!controls.hasNext}
                    onClick={controls.onNext}
                  >
                    Next
                  </Button>
                </nav>
              </section>
              <div className="hidden min-w-0 rounded-xl bg-surface p-2 shadow-md xl:block">
                <Table
                  caption="Audit log"
                  rows={page.items}
                  columns={columns}
                  rowKey={(entry) => entry.id}
                  emptyTitle="No entries"
                  emptyText="Nothing matches these filters."
                  server={controls}
                />
              </div>
            </>
          );
        }}
      </PageState>
    </div>
  );
}
