'use client';

import type { LeadRow } from '@firmivra/types';
import { ActionMenu, Avatar, Badge, Button, IconButton, Table, type Column } from '@firmivra/ui';
import {
  ArrowCounterClockwise,
  Archive,
  CalendarBlank,
  ChartLine,
  ChatCircleDots,
  DotsThreeVertical,
  EnvelopeSimple,
  Eye,
  NotePencil,
  Phone,
  PencilSimple,
  Tag,
  UserPlus,
  ArrowsClockwise,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import { clockText, dayText } from '../[id]/_components/profile-shared';
import {
  dateLabel,
  fullName,
  PRIORITY_LABELS,
  priorityTone,
  SOURCE_LABELS,
  STAGE_LABELS,
  stageTone,
} from './lead-shared';

/** Preferred contact methods, as Add New Lead names them. */
const CHANNEL_LABELS: Record<LeadRow['preferredContact'][number], string> = {
  PHONE: 'Phone',
  EMAIL: 'Email',
  SMS: 'SMS',
};

export type LeadRowAction = 'APPOINTMENT' | 'ASSIGN' | 'ARCHIVE' | 'EDIT' | 'STAGE' | 'TAGS';

interface LeadsTableProps {
  rows: LeadRow[];
  /** Instead of "No leads match these filters" (the list could not load: say why). */
  empty?: { title: string; text: string } | undefined;
  total: number;
  page: number;
  pageSize: number;
  selected: string[];
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  onSelectionChange: (keys: string[]) => void;
  onCall: (lead: LeadRow) => void;
  onMessage: (lead: LeadRow, channel: 'EMAIL' | 'SMS') => void;
  onRowAction: (lead: LeadRow, action: LeadRowAction) => void;
  /**
   * Archived Leads (L10): names are not links (an archived lead has no workspace until it is
   * restored) and Restore is the only action, when the member may restore.
   */
  archived?: { onRestore: (lead: LeadRow) => void; canRestore: boolean };
  /** Archive (Delete) in the row's menu: Firm Admin only, the Owner and the Admin (L11). */
  canDelete?: boolean;
}

/**
 * The list's columns. Leads Review Two row 26: the days and times are the firm's, a time labelled
 * with its zone ("2:15 PM EST"), as on the lead's own pages.
 */
const leadColumns = (timeZone: string | undefined): Column<LeadRow>[] => [
  {
    id: 'name',
    label: 'Name',
    // Leads R2 6: wide enough to read; with the columns below, the whole table still fits 1440 px
    // with the menu open (R1's audit). R2 6b: a long name wraps onto as many lines as it needs,
    // never cut off after two.
    className: 'w-34',
    cell: (lead) => {
      const name = fullName(lead.firstName, lead.lastName, lead.email);
      return (
        <Link
          href={`/leads/${lead.id}`}
          title={name}
          className="flex min-w-0 items-center gap-1 text-navigation hover:underline"
        >
          <Avatar name={name} src={lead.avatarUrl ?? undefined} size="md" />
          <span className="flex min-w-0 flex-col">
            <span className="text-xs font-semibold break-words">{name}</span>
            {/* Leads Review Two row 3: the business or company typed in Add New Lead. */}
            {lead.businessName ? (
              <span className="text-xs font-normal break-words text-muted">
                {lead.businessName}
              </span>
            ) : null}
          </span>
        </Link>
      );
    },
  },
  {
    id: 'contact',
    label: 'Contact Info',
    className: 'w-25',
    cell: (lead) => (
      <span className="block min-w-0">
        {lead.phone ? (
          <span className="block truncate text-xs font-semibold text-navigation">{lead.phone}</span>
        ) : null}
        <span className="block truncate text-muted" title={lead.email}>
          {lead.email}
        </span>
      </span>
    ),
  },
  {
    id: 'source',
    label: 'Lead Source / Campaign',
    className: 'w-23',
    cell: (lead) => (
      <span className="block min-w-0">
        <span className="block truncate text-xs font-semibold text-navigation">
          {SOURCE_LABELS[lead.source]}
        </span>
        {lead.campaign?.name || lead.sourceDetail ? (
          <span
            className="block truncate text-xs font-normal text-muted"
            title={lead.campaign?.name ?? lead.sourceDetail ?? undefined}
          >
            {lead.campaign?.name ?? lead.sourceDetail}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: 'services',
    label: 'Services Interested In',
    className: 'w-26',
    cell: (lead) => (
      <span className="flex min-w-0 flex-wrap gap-1">
        {lead.services.length ? (
          lead.services.map((service) => (
            <Badge key={service.id} tone="info">
              {service.name}
            </Badge>
          ))
        ) : (
          <span className="text-muted">—</span>
        )}
      </span>
    ),
  },
  {
    id: 'priority',
    label: 'Priority',
    className: 'w-15',
    cell: (lead) => (
      <Badge tone={priorityTone(lead.priority)}>{PRIORITY_LABELS[lead.priority]}</Badge>
    ),
  },
  {
    id: 'stage',
    label: 'Status',
    className: 'w-19',
    cell: (lead) => <Badge tone={stageTone(lead.stage)}>{STAGE_LABELS[lead.stage]}</Badge>,
  },
  {
    id: 'lastContact',
    label: 'Last Contact',
    className: 'w-18',
    cell: (lead) => (
      <span className="block min-w-0">
        {lead.lastContact ? (
          <time dateTime={lead.lastContact.at} className="block">
            <span className="block">{dayText(lead.lastContact.at, timeZone)}</span>
            <span className="block text-muted">{clockText(lead.lastContact.at, timeZone)}</span>
          </time>
        ) : (
          <span className="text-muted">No contact yet</span>
        )}
      </span>
    ),
  },
  {
    id: 'nextAction',
    label: 'Next Action',
    className: 'w-21',
    cell: (lead) => {
      const action = lead.nextAction;
      if (!action) return <span className="min-w-28 text-muted">No further action</span>;
      const label = action.type
        .replaceAll('_', ' ')
        .toLowerCase()
        .replace(/^./, (char) => char.toUpperCase());
      return (
        <span
          className={`block min-w-0 ${action.overdue ? 'rounded-md bg-danger-soft px-1 py-1 text-danger' : ''}`}
        >
          <span
            className={`${action.overdue ? 'block font-medium' : 'block text-xs font-semibold text-navigation'}`}
          >
            {action.overdue ? `Overdue: ${label}` : label}
          </span>
          {action.dueAt ? (
            <time dateTime={action.dueAt} className={action.overdue ? 'block' : 'block text-muted'}>
              {dateLabel(action.dueAt, true, timeZone)}
            </time>
          ) : null}
        </span>
      );
    },
  },
  {
    id: 'assigned',
    label: 'Assigned To',
    className: 'w-18',
    cell: (lead) =>
      lead.assignedTo ? (
        <span className="flex min-w-0 items-center gap-1">
          <Avatar name={lead.assignedTo.name} size="sm" />
          <span className="min-w-0 truncate text-xs font-semibold">{lead.assignedTo.name}</span>
        </span>
      ) : (
        <span className="text-muted">Unassigned</span>
      ),
  },
  // Her written spec's Preferred column (Rasel, Oct 24): the contact methods the lead chose.
  {
    id: 'preferred',
    label: 'Preferred',
    className: 'w-14',
    cell: (lead) =>
      lead.preferredContact.length ? (
        <span className="flex flex-col text-xs">
          {lead.preferredContact.map((channel) => (
            <span key={channel}>{CHANNEL_LABELS[channel]}</span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-muted">Not set</span>
      ),
  },
  {
    id: 'createdAt',
    label: 'Date Added',
    className: 'w-16',
    cell: (lead) => (
      <time
        dateTime={lead.createdAt}
        className="block truncate"
        title={dateLabel(lead.createdAt, false, timeZone)}
      >
        {dateLabel(lead.createdAt, false, timeZone)}
      </time>
    ),
  },
];

/** The archived view's columns: the name as text, not a link to a workspace (L10). */
const archivedColumns = (columns: Column<LeadRow>[]): Column<LeadRow>[] =>
  columns.map((column) =>
    column.id === 'name'
      ? {
          ...column,
          cell: (lead) => {
            const name = fullName(lead.firstName, lead.lastName, lead.email);
            return (
              <span className="flex min-w-0 items-center gap-1 text-navigation" title={name}>
                <Avatar name={name} src={lead.avatarUrl ?? undefined} size="md" />
                <span className="flex min-w-0 flex-col">
                  <span className="text-xs font-semibold break-words">{name}</span>
                  {lead.businessName ? (
                    <span className="text-xs font-normal break-words text-muted">
                      {lead.businessName}
                    </span>
                  ) : null}
                </span>
              </span>
            );
          },
        }
      : column,
  );

export function LeadsTable({
  rows,
  empty,
  total,
  page,
  pageSize,
  selected,
  onPage,
  onPageSize,
  onSelectionChange,
  onCall,
  onMessage,
  onRowAction,
  archived,
  canDelete = false,
}: LeadsTableProps) {
  const router = useRouter();
  const timeZone = useFirmTimeZone();
  const columns = useMemo(() => leadColumns(timeZone), [timeZone]);
  const shown = useMemo(() => (archived ? archivedColumns(columns) : columns), [archived, columns]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="min-w-0 rounded-card border border-border bg-surface [&_nav]:!pl-3 [&_nav]:!pr-3 [&_nav]:!pb-3 [&_td_span.rounded-pill]:!rounded-md">
      <Table
        caption="Leads"
        rows={rows}
        columns={shown}
        rowKey={(lead) => lead.id}
        dense
        noun="leads"
        // Column widths and 12 px text from leads/source/leads.jpg, so every column fits at 1440 px
        // (R1 firm audit, Oct 20). Leads R2 6: on a narrower window the table scrolls inside its
        // frame while the select box, the name and the actions stay in place at its edges.
        // Leads Review 3 (Red-N3): the pinned cells take the row's hover and selected colours, so
        // they never show as a white block over the row.
        tableClassName="table-fixed [&_th:first-child]:sticky [&_th:first-child]:left-0 [&_th:first-child]:z-10 [&_th:first-child]:bg-table-head [&_td:first-child]:sticky [&_td:first-child]:left-0 [&_td:first-child]:z-10 [&_td:first-child]:bg-surface [&_th:nth-child(2)]:sticky [&_th:nth-child(2)]:left-10 [&_th:nth-child(2)]:z-10 [&_th:nth-child(2)]:bg-table-head [&_td:nth-child(2)]:sticky [&_td:nth-child(2)]:left-10 [&_td:nth-child(2)]:z-10 [&_td:nth-child(2)]:bg-surface [&_th:last-child]:sticky [&_th:last-child]:right-0 [&_th:last-child]:z-10 [&_th:last-child]:bg-table-head [&_td:last-child]:sticky [&_td:last-child]:right-0 [&_td:last-child]:z-10 [&_td:last-child]:border-l [&_td:last-child]:border-divider [&_td:last-child]:bg-surface [&_tr:hover>td:first-child]:bg-subtle [&_tr[data-selected]>td:first-child]:bg-info-soft [&_tr:hover>td:nth-child(2)]:bg-subtle [&_tr[data-selected]>td:nth-child(2)]:bg-info-soft [&_tr:hover>td:last-child]:bg-subtle [&_tr[data-selected]>td:last-child]:bg-info-soft [&_thead]:!text-navigation [&_th]:!whitespace-normal [&_th]:!px-1 [&_th]:!text-xs [&_th]:!font-semibold [&_th]:!text-navigation [&_th:first-child]:!w-10 [&_th:first-child]:!pl-3 [&_td:first-child]:!pl-3 [&_th:last-child]:!w-48 [&_th:last-child]:!text-left [&_td]:!px-1 [&_td]:!py-2 [&_td:last-child]:!w-48 [&_td:last-child>div]:!justify-start"
        pageSize={pageSize}
        pageSizes={[8, 16, 24]}
        onPageSize={onPageSize}
        server={{
          page,
          hasPrevious: page > 1,
          hasNext: page < pageCount,
          total,
          onPage,
          onNext: () => onPage(page + 1),
          onPrevious: () => onPage(page - 1),
          onSort: () => undefined,
        }}
        selection={{ selected, onChange: onSelectionChange }}
        emptyTitle={empty?.title ?? 'No leads match these filters'}
        emptyText={empty?.text ?? 'Try another search or clear a filter to see more leads.'}
        rowActions={(lead) =>
          archived ? (
            archived.canRestore ? (
              <Button
                variant="secondary"
                onClick={() => archived.onRestore(lead)}
                aria-label={`Restore ${fullName(lead.firstName, lead.lastName, lead.email)}`}
              >
                <ArrowCounterClockwise aria-hidden weight="bold" className="size-4" />
                Restore
              </Button>
            ) : null
          ) : (
            <>
              <IconButton
                icon={Phone}
                label={`Call ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                disabled={!lead.phone}
                className="!size-6"
                onClick={() => onCall(lead)}
              />
              <IconButton
                icon={EnvelopeSimple}
                tone="danger"
                label={`Send email to ${lead.email}`}
                className="!size-6"
                onClick={() => onMessage(lead, 'EMAIL')}
              />
              <IconButton
                icon={ChatCircleDots}
                tone="action"
                label={`Send SMS to ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                disabled={!lead.phone}
                className="!size-6"
                onClick={() => onMessage(lead, 'SMS')}
              />
              <IconButton
                icon={CalendarBlank}
                tone="action"
                label={`Schedule an appointment with ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                className="!size-6"
                onClick={() => onRowAction(lead, 'APPOINTMENT')}
              />
              <IconButton
                icon={NotePencil}
                tone="accent"
                label={`View notes for ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                className="!size-6"
                onClick={() => router.push(`/leads/${lead.id}/notes`)}
              />
              <IconButton
                icon={ChartLine}
                tone="action"
                label={`View activity for ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                className="!size-6"
                onClick={() => router.push(`/leads/${lead.id}/activity`)}
              />
              <ActionMenu
                label={`More actions for ${fullName(lead.firstName, lead.lastName, lead.email)}`}
                className="[&>button>svg:last-child]:hidden [&>button]:!size-6 [&>button]:!min-h-0 [&>button]:!gap-0 [&>button]:!justify-center [&>button]:!px-0"
                trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-4" />}
                sections={[
                  {
                    title: 'Lead',
                    items: [
                      {
                        label: 'View',
                        icon: Eye,
                        onSelect: () => router.push(`/leads/${lead.id}`),
                      },
                      {
                        label: 'Edit',
                        icon: PencilSimple,
                        onSelect: () => onRowAction(lead, 'EDIT'),
                      },
                      {
                        label: 'Assign',
                        icon: UserPlus,
                        onSelect: () => onRowAction(lead, 'ASSIGN'),
                      },
                      { label: 'Tags', icon: Tag, onSelect: () => onRowAction(lead, 'TAGS') },
                      {
                        label: 'Change Status',
                        icon: ArrowsClockwise,
                        onSelect: () => onRowAction(lead, 'STAGE'),
                      },
                      ...(lead.stage === 'CONVERTED' || lead.stage === 'DECLINED'
                        ? []
                        : [
                            {
                              label: 'Convert to Client',
                              icon: UserPlus,
                              onSelect: () => router.push(`/leads/${lead.id}/convert`),
                            },
                          ]),
                      ...(canDelete
                        ? [
                            {
                              label: 'Archive',
                              icon: Archive,
                              danger: true,
                              onSelect: () => onRowAction(lead, 'ARCHIVE'),
                            },
                          ]
                        : []),
                    ],
                  },
                ]}
              />
            </>
          )
        }
      />
    </div>
  );
}
