'use client';

import type {
  ComplianceRiskReason,
  ComplianceWorkQueueFilter,
  ComplianceWorkQueueItem,
} from '@firmivra/types';
import { Badge, type BadgeTone, Pagination } from '@firmivra/ui';
import { WarningDiamond } from '@phosphor-icons/react';
import { OriginLink } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_KEY, dayText, quiet } from './compliance-shared';
import { NEXT_ACTION_TEXT } from './deadline-headline';

const FILTERS: { id: ComplianceWorkQueueFilter; label: string }[] = [
  { id: 'ALL', label: 'All at risk' },
  { id: 'UNASSIGNED', label: 'Unassigned' },
  { id: 'OVERDUE', label: 'Overdue' },
  { id: 'BLOCKED', label: 'Blocked' },
];

const REASON: Record<ComplianceRiskReason, { label: string; tone: BadgeTone }> = {
  OVERDUE: { label: 'Overdue', tone: 'danger' },
  BLOCKED: { label: 'Blocked: waiting on the client', tone: 'warning' },
  UNASSIGNED: { label: 'No owner', tone: 'neutral' },
  HIGH_PRIORITY: { label: 'High priority', tone: 'purple' },
};

const PAGE_SIZE = 10;

/** The filter in the address, or All when it is missing or not one of the four. */
export const queueFilterOf = (value: string | null): ComplianceWorkQueueFilter =>
  FILTERS.find((f) => f.id === value)?.id ?? 'ALL';

const dueText = (days: number, due: string) =>
  days < 0
    ? `${dayText(due)} · ${-days} ${days === -1 ? 'day' : 'days'} overdue`
    : days === 0
      ? `${dayText(due)} · due today`
      : `${dayText(due)} · due in ${days} ${days === 1 ? 'day' : 'days'}`;

function QueueRow({ item }: { item: ComplianceWorkQueueItem }) {
  const d = item.deadline;
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3 md:flex-row md:items-start md:justify-between md:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <OriginLink
          href={`/compliance/${d.id}`}
          className="font-medium text-heading hover:underline"
          data-testid="queue-link"
        >
          {d.name}
        </OriginLink>
        <span className="text-sm text-muted">
          {d.client.displayName} · {dueText(d.daysUntilDue, d.extendedDueOn ?? d.dueOn)}
        </span>
        <span className="flex flex-wrap gap-1.5" aria-label="Why it is at risk">
          {item.reasons.map((r) => (
            <Badge key={r} tone={REASON[r].tone}>
              {REASON[r].label}
            </Badge>
          ))}
        </span>
      </div>
      <dl className="grid shrink-0 grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm md:w-80">
        <dt className="text-muted">Owner</dt>
        <dd className="min-w-0 break-words text-heading" data-testid="queue-owner">
          {d.assignedTo?.name ?? 'Unassigned'}
        </dd>
        <dt className="text-muted">Next step</dt>
        <dd className="min-w-0 break-words text-heading" data-testid="queue-action">
          {NEXT_ACTION_TEXT[item.nextAction]}
        </dd>
      </dl>
    </li>
  );
}

/**
 * Red-N2 (Compliance Review 3): the At Risk work queue. Each at-risk deadline says why it is at
 * risk, who owns it and the next step, and the list filters to the unassigned, overdue or blocked
 * ones (each with its count) without opening a record. The filter and page live in the address
 * (`queue`, `queuePage`), so Back from a deadline returns to the same list.
 */
export function AtRiskQueue({
  filter,
  page,
  onChange,
}: {
  filter: ComplianceWorkQueueFilter;
  page: number;
  onChange: (filter: ComplianceWorkQueueFilter, page: number) => void;
}) {
  const queue = useApiQuery([...COMPLIANCE_KEY, 'work-queue', filter, page], () =>
    api.compliance.workQueue({ filter, page, pageSize: PAGE_SIZE }),
  );
  const data = queue.data;
  const count = (id: ComplianceWorkQueueFilter) =>
    data
      ? {
          ALL: data.counts.all,
          UNASSIGNED: data.counts.unassigned,
          OVERDUE: data.counts.overdue,
          BLOCKED: data.counts.blocked,
        }[id]
      : null;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <section
      className="min-w-0 rounded-xl bg-surface p-4 shadow-md"
      aria-labelledby="queue-title"
      data-testid="at-risk-queue"
    >
      <header className="mb-3 flex flex-col gap-1">
        <h2
          id="queue-title"
          className="flex items-center gap-3 font-display text-lg font-bold text-heading"
        >
          <span
            aria-hidden
            className="flex size-9 items-center justify-center rounded-lg bg-danger-soft text-danger"
          >
            <WarningDiamond weight="fill" className="size-5" />
          </span>
          At Risk Work Queue
        </h2>
        <p className="text-sm text-muted">
          Open deadlines past their date, or due within {data?.atRiskDays ?? '…'} days and waiting
          on the client, without an owner or high priority.
        </p>
      </header>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map((f) => {
          const n = count(f.id);
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => onChange(f.id, 1)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm font-medium ${
                filter === f.id
                  ? 'border-action bg-action text-on-action'
                  : 'border-border bg-surface text-text hover:bg-canvas'
              }`}
            >
              {f.label}
              {n === null ? null : <span data-testid={`queue-count-${f.id}`}>({n})</span>}
            </button>
          );
        })}
      </div>
      {!data || data.items.length === 0 ? (
        <p className={quiet}>
          {queue.isError
            ? 'The work queue is not available right now.'
            : queue.isPending
              ? 'Loading…'
              : filter === 'ALL'
                ? 'No deadlines are at risk.'
                : `No ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} deadlines are at risk.`}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-divider" data-testid="queue-rows">
            {data.items.map((item) => (
              <QueueRow key={item.deadline.id} item={item} />
            ))}
          </ul>
          {data.total > PAGE_SIZE ? (
            <div className="mt-3">
              <Pagination
                page={page}
                pageCount={pageCount}
                onPage={(next) => onChange(filter, next)}
                summary={`${data.total} at risk`}
              />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
