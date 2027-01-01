import { addDays, wallTime, zonedDate, zonedInstant } from '../appointments/calendar.js';
import type { TxClient } from '@firmivra/db';
import type { AutomationCondition } from '@firmivra/types';
import { liveClient } from '../tasks/task-common.js';
import { AUDIT_EVENTS, clientTypes, loadAuditEvent, providerName, rowId } from './audit-events.js';
import { CONFIRMABLE_EVENTS, eventOf, PROVIDER_EVENT } from './catalog.js';
import type { FieldValue } from './logic.js';
import { withClient } from '../appointments/appointment-party.js';
import type { BusinessCalendar } from './business-days.js';
import { businessDateShifted, businessDaysShifted } from './business-days.js';

// The records an event can start a rule for. Each event reads the firm's own tables (the
// transaction's scope is the firm), puts what a condition can test into `fields`, and gives the
// date the timing is measured from (`at`) and the occurrence the run is keyed by, so the same
// event for the same record never starts a second run.

export interface Candidate {
  recordKind: string;
  recordId: string;
  clientId: string | null;
  label: string;
  /** The date a before or after timing is measured from. */
  at: Date | null;
  /** What makes this occurrence of the event: a due date, a start time. */
  occurrence: string;
  fields: Record<string, FieldValue>;
  /**
   * A dated record's last change: it can't have come due before it was in this state (an
   * invoice opened, a task added already late, a client added on the rule's day).
   */
  changedAt?: Date;
}

export interface Timing {
  timing: 'IMMEDIATE' | 'BEFORE' | 'AFTER' | 'SCHEDULED';
  offsetValue: number | null;
  offsetUnit: 'MINUTE' | 'HOUR' | 'DAY' | 'BUSINESS_DAY' | null;
}

export interface Scope {
  businessId: string;
  now: Date;
  /** The firm's day today (YYYY-MM-DD). */
  today: string;
  /** Records created before this are not new (an immediate event for new records). */
  since: Date;
  recordId?: string;
  /**
   * Automations Review 3 R32: a run's own occurrence, for an event that is a row of its own (an
   * audit entry, a confirmation, a sync, a provider event), so later ones never hide it. A dated
   * record is read as it is now.
   */
  occurrence?: string;
  limit?: number;
  /** AU-F30: a confirmable event's source (Manual confirmation when left out). */
  source?: 'INTEGRATION_VERIFIED' | 'MANUAL' | 'EITHER';
  /** Automations Review 3 R03: the day an "On a date you choose" rule runs on. */
  onDate?: string;
  /** The firm's time zone: a moment's day (a client added, an appointment) is the firm's day. */
  timezone?: string;
  /** The firm's hours and holidays, loaded only for a business-day trigger offset. */
  calendar?: BusinessCalendar;
  /** Audit-backed scans may stop paging after a page of matching occurrences was handled. */
  stopAuditPageIfHandled?: (candidates: Candidate[]) => Promise<boolean>;
  /** Positive provider conditions are pushed into the event query to keep scans selective. */
  providerEventFilter?: ProviderEventFilter;
  /** Stop after a fully handled provider-event page; the hard cap still bounds first scans. */
  stopProviderPageIfHandled?: (candidates: Candidate[]) => Promise<boolean>;
}

export interface ProviderEventFilter {
  connectionIds?: string[];
  eventTypes?: string[];
}

const UNIT_MS = { MINUTE: 60_000, HOUR: 3_600_000, DAY: 86_400_000 } as const;
const DAY = 86_400_000;
const PAGE_SIZE = 500;
const LIMIT = 2_000;
const PROVIDER_EVENT_SCAN_CAP = 2_000;
const PROVIDER_EVENT_PAGE_SIZE = 500;

/** Push safe, positive equality conditions into the provider-event SQL query. */
export function providerEventFilterOf(
  conditions: readonly AutomationCondition[],
  matchMode: 'ALL' | 'ANY',
): ProviderEventFilter | undefined {
  if (matchMode !== 'ALL') return undefined;
  const connectionIds: string[] = [];
  const eventTypes: string[] = [];
  for (const condition of conditions) {
    if (condition.operator !== 'IS' || typeof condition.value !== 'string') continue;
    const target =
      condition.field === 'integrationConnectionId'
        ? connectionIds
        : condition.field === 'providerEventType'
          ? eventTypes
          : null;
    if (target && !target.includes(condition.value)) target.push(condition.value);
  }
  if (connectionIds.length === 0 && eventTypes.length === 0) return undefined;
  // Under ALL, two different equality values for the same field can never match.
  const impossible = (values: string[]) => values.length > 1;
  return {
    ...(connectionIds.length
      ? { connectionIds: impossible(connectionIds) ? [] : connectionIds }
      : {}),
    ...(eventTypes.length ? { eventTypes: impossible(eventTypes) ? [] : eventTypes } : {}),
  };
}

/** Has the timing's moment come for a record whose reference date is `at`? */
export function timingHolds(
  t: Timing,
  at: Date | null,
  now: Date,
  timezone?: string,
  calendar?: BusinessCalendar,
  dateOnly = false,
): boolean {
  if (t.timing === 'IMMEDIATE') return true;
  if (t.timing === 'SCHEDULED' || at === null || t.offsetValue === null || t.offsetUnit === null)
    return false;
  const moment = dueMoment(t, at, timezone, calendar, dateOnly);
  if (moment === null) return false;
  // Before stops a day after the date: for a day, at its end in the firm's zone.
  const last = dateOnly && timezone ? zonedInstant(timezone, dayOf(at), 1_440) : at.getTime() + DAY;
  return t.timing === 'BEFORE'
    ? now.getTime() >= moment && now.getTime() <= last
    : now.getTime() >= moment;
}

/**
 * When a record's timing comes due: the event itself (Immediate), or its date moved by the offset.
 * Automations Review 3 R32: in the firm's zone a day offset is calendar days at the same wall time
 * ("1 day before" a 09:00 appointment is 09:00 the day before, even across a clock change).
 */
export function dueMoment(
  t: Timing,
  at: Date | null,
  timezone?: string,
  calendar?: BusinessCalendar,
  dateOnly = false,
): number | null {
  if (at === null) return null;
  if (t.timing === 'IMMEDIATE') return at.getTime();
  if (t.timing === 'SCHEDULED' || t.offsetValue === null || t.offsetUnit === null) return null;
  const sign = t.timing === 'BEFORE' ? -1 : 1;
  if (t.offsetUnit === 'BUSINESS_DAY') {
    if (!calendar) return null;
    return (
      dateOnly
        ? businessDateShifted(at, sign * t.offsetValue, calendar)
        : businessDaysShifted(at, sign * t.offsetValue, calendar)
    ).getTime();
  }
  if (t.offsetUnit === 'DAY' && timezone)
    return shiftDays(at, sign * t.offsetValue, timezone, dateOnly);
  // R32: hours and minutes around a day count from its start in the firm's zone, as days do.
  const from = dateOnly && timezone ? zonedInstant(timezone, dayOf(at), 0) : at.getTime();
  return from + sign * t.offsetValue * UNIT_MS[t.offsetUnit];
}

/**
 * Automations Review 3 R11: the events whose `at` is a day (UTC midnight of the record's date),
 * and how many days after that date each first loads (overdue is the day after it was due).
 */
const DATE_EVENTS: Record<string, number> = {
  'client.on_date': 0,
  'invoice.overdue': 1,
  'task.overdue': 1,
  'deadline.approaching': 0,
  'intake.due': 0,
  'document.request_due': 0,
  'tax_return.due': 0,
};
/** The events whose `at` is the moment it happened (a row written then): findable from then on. */
const EVENT_MOMENTS: ReadonlySet<string> = new Set([
  'client.created',
  'integration.sync_completed',
  'integration.sync_failed',
  'integration.reauthorization_needed',
  ...CONFIRMABLE_EVENTS.map((e) => e.code),
  ...Object.keys(AUDIT_EVENTS),
]);

/**
 * Automations Review 3 R11: the first moment a running scheduler would have found this
 * occurrence due, for the missed-run check; null when that can't be known, so it is never
 * called missed. A dated record counts from the start of its first day in the firm's zone (and
 * not before its last change); an event from the moment it happened. A before timing never
 * counts (a record booked inside its window was never due earlier), nor does a time people set
 * and move (an appointment, a lead's follow-up).
 */
export function missedSince(
  event: string,
  t: Timing,
  c: Pick<Candidate, 'at' | 'changedAt'>,
  timezone: string,
  calendar?: BusinessCalendar,
): number | null {
  if (c.at === null || (t.timing !== 'IMMEDIATE' && t.timing !== 'AFTER')) return null;
  const days = DATE_EVENTS[event];
  if (days !== undefined) {
    const start = zonedInstant(timezone, addDays(dayOf(c.at), days), 0);
    const due =
      t.timing === 'AFTER'
        ? Math.max(start, dueMoment(t, c.at, timezone, calendar, true) ?? start)
        : start;
    return c.changedAt ? Math.max(due, c.changedAt.getTime()) : due;
  }
  return EVENT_MOMENTS.has(event) ? dueMoment(t, c.at, timezone, calendar) : null;
}

/** The moment an event that is a row of its own happened; null for a dated record. */
export const happenedAt = (event: string, c: Pick<Candidate, 'at'>): number | null =>
  EVENT_MOMENTS.has(event) && c.at ? c.at.getTime() : null;

/** The instant `days` calendar days from `at` in `timezone`, at the same wall-clock time. */
export function shiftDays(at: Date, days: number, timezone: string, dateOnly = false): number {
  if (dateOnly) return zonedInstant(timezone, addDays(dayOf(at), days), 0);
  const date = zonedDate(timezone, at.getTime());
  const wallMinutes = (wallTime(timezone, at.getTime()) - Date.parse(`${date}T00:00:00Z`)) / 60_000;
  return zonedInstant(timezone, addDays(date, days), wallMinutes);
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
/** A moment's day in the firm's time zone (UTC when the scope has none). */
const dayIn = (s: Scope, d: Date | null) =>
  d ? (s.timezone ? zonedDate(s.timezone, d.getTime()) : dayOf(d)) : null;
const todayDate = (today: string) => new Date(`${today}T00:00:00.000Z`);
const daysBetween = (today: string, d: Date) =>
  Math.floor((Date.parse(`${today}T00:00:00Z`) - d.getTime()) / DAY);

const clientSelect = { id: true, accountType: true, displayName: true } as const;
/** A lead still being worked (R37's pipeline): not a draft and not closed. */
const OPEN_LEAD = [
  'SUBMITTED',
  'IN_REVIEW',
  'CONTACTED',
  'IN_FOLLOW_UP',
  'APPOINTMENT_SCHEDULED',
  'QUALIFIED',
] as const;

type Loader = (tx: TxClient, scope: Scope) => Promise<Candidate[]>;

const LOADERS: Record<string, Loader> = {
  // Automations Review 3 R03: on the rule's day (or the first scan after it), once for each live
  // client; the day is the occurrence, so a client is never acted on twice for it. A day before
  // the rule was saved never runs (a rule saved late does nothing rather than act on the past),
  // and a client added after the day was not there to act on.
  'client.on_date': async (tx, s) => {
    // A run's record looked up as it is now (a re-run, a branch's condition) has no day: today.
    const day = s.onDate ?? (s.recordId ? s.today : undefined);
    if (!day || s.today < day || day < (dayIn(s, s.since) ?? day)) return [];
    const dayEnd =
      s.onDate && s.timezone ? new Date(zonedInstant(s.timezone, day, 1_440)) : undefined;
    const out: Candidate[] = [];
    const maxRows = s.limit ?? Number.MAX_SAFE_INTEGER;
    let cursorId: string | undefined;
    while (out.length < maxRows) {
      const take = Math.min(PAGE_SIZE, maxRows - out.length);
      const rows = await tx.client.findMany({
        where: {
          businessId: s.businessId,
          archivedAt: null,
          ...(dayEnd ? { createdAt: { lt: dayEnd } } : {}),
          ...(s.recordId ? { id: s.recordId } : {}),
        },
        select: {
          id: true,
          accountType: true,
          displayName: true,
          status: true,
          assignedUserId: true,
          updatedAt: true,
          tags: { select: { tagId: true, createdAt: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        take,
      });
      if (rows.length === 0) break;
      out.push(
        ...rows.map((c) => ({
          recordKind: 'client',
          recordId: c.id,
          clientId: c.id,
          label: c.displayName,
          at: todayDate(day),
          occurrence: `date:${day}`,
          changedAt: new Date(
            Math.max(c.updatedAt.getTime(), ...c.tags.map((t) => t.createdAt.getTime())),
          ),
          fields: {
            clientType: c.accountType,
            status: c.status,
            tags: c.tags.map((t) => t.tagId),
            assignedUserId: c.assignedUserId,
          },
        })),
      );
      cursorId = rows.at(-1)!.id;
      if (rows.length < take) break;
    }
    return out;
  },
  'client.created': async (tx, s) => {
    const rows = await tx.client.findMany({
      where: {
        businessId: s.businessId,
        archivedAt: null,
        createdAt: { gte: s.since, lte: s.now },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        accountType: true,
        displayName: true,
        status: true,
        source: true,
        createdAt: true,
        assignedUserId: true,
        tags: { select: { tagId: true } },
      },
      // Automations Review 3 R01: the newest first, then in order (as loadAuditEvent reads).
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: s.limit ?? LIMIT,
    });
    rows.reverse();
    return rows.map((c) => ({
      recordKind: 'client',
      recordId: c.id,
      clientId: c.id,
      label: c.displayName,
      at: c.createdAt,
      occurrence: 'created',
      fields: {
        clientType: c.accountType,
        status: c.status,
        source: c.source,
        tags: c.tags.map((t) => t.tagId),
        assignedUserId: c.assignedUserId,
      },
    }));
  },
  'invoice.overdue': async (tx, s) => {
    const rows = await tx.invoice.findMany({
      where: {
        businessId: s.businessId,
        status: 'OPEN',
        dueOn: { lt: todayDate(s.today) },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        number: true,
        dueOn: true,
        totalCents: true,
        updatedAt: true,
        client: { select: clientSelect },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    // What was paid (online and offline), as Invoices counts it (app_invoice_paid_cents).
    const paid = new Map(
      rows.length === 0
        ? []
        : (
            await tx.$queryRaw<{ id: string; paid: bigint | number }[]>`
              SELECT id::text AS id, app_invoice_paid_cents(id) AS paid FROM invoices
              WHERE business_id = ${s.businessId}::uuid
                AND id = ANY(${rows.map((i) => i.id)}::uuid[])`
          ).map((p) => [p.id, Number(p.paid)]),
    );
    return rows.map((i) => ({
      recordKind: 'invoice',
      recordId: i.id,
      clientId: i.client.id,
      label: i.number,
      at: i.dueOn,
      occurrence: i.dueOn ? dayOf(i.dueOn) : 'undated',
      changedAt: i.updatedAt,
      fields: {
        clientType: i.client.accountType,
        totalCents: i.totalCents,
        balanceCents: Math.max(i.totalCents - (paid.get(i.id) ?? 0), 0),
        paymentStatus: (paid.get(i.id) ?? 0) > 0 ? 'PARTLY_PAID' : 'UNPAID',
        daysOverdue: i.dueOn ? daysBetween(s.today, i.dueOn) : null,
        dueOn: i.dueOn ? dayOf(i.dueOn) : null,
      },
    }));
  },
  'deadline.approaching': async (tx, s) => {
    const rows = await tx.complianceDeadline.findMany({
      where: {
        businessId: s.businessId,
        archivedAt: null,
        status: { in: ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'] },
        dueOn: { gte: todayDate(s.today) },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        name: true,
        dueOn: true,
        type: true,
        priority: true,
        status: true,
        jurisdiction: true,
        taxYear: true,
        client: { select: clientSelect },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((d) => ({
      recordKind: 'deadline',
      recordId: d.id,
      clientId: d.client.id,
      label: d.name,
      at: d.dueOn,
      occurrence: dayOf(d.dueOn),
      fields: {
        clientType: d.client.accountType,
        deadlineType: d.type,
        priority: d.priority,
        deadlineStatus: d.status,
        jurisdiction: d.jurisdiction,
        taxYear: d.taxYear,
        dueOn: dayOf(d.dueOn),
      },
    }));
  },
  'task.overdue': async (tx, s) => {
    const rows = await tx.task.findMany({
      where: {
        businessId: s.businessId,
        status: 'OPEN',
        // A lead's task has no client (Leads R2 2): it is the lead's, not a client's work.
        leadId: null,
        archivedAt: null,
        dueOn: { lt: todayDate(s.today) },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        title: true,
        dueOn: true,
        priority: true,
        progress: true,
        assignedUserId: true,
        updatedAt: true,
        client: { select: clientSelect },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((t) => {
      // An OPEN task is never a draft, so it has its client.
      const client = liveClient(t.client);
      return {
        recordKind: 'task',
        recordId: t.id,
        clientId: client.id,
        label: t.title,
        at: t.dueOn,
        occurrence: t.dueOn ? dayOf(t.dueOn) : 'undated',
        changedAt: t.updatedAt,
        fields: {
          clientType: client.accountType,
          priority: t.priority,
          daysOverdue: t.dueOn ? daysBetween(s.today, t.dueOn) : null,
          taskProgress: t.progress,
          taskAssignedUserId: t.assignedUserId,
          dueOn: t.dueOn ? dayOf(t.dueOn) : null,
        },
      };
    });
  },
  'appointment.upcoming': async (tx, s) => {
    const rows = await tx.appointment.findMany({
      where: {
        businessId: s.businessId,
        status: 'SCHEDULED',
        startsAt: { gte: s.now },
        // P4-1: automations run on clients' records; a lead's own appointment is not one.
        clientId: { not: null },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        startsAt: true,
        locationKind: true,
        typeId: true,
        confirmedAt: true,
        service: { select: { kind: true } },
        client: { select: clientSelect },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((appointment) => {
      const a = withClient(appointment);
      return {
        recordKind: 'appointment',
        recordId: a.id,
        clientId: a.client.id,
        label: 'Appointment',
        at: a.startsAt,
        occurrence: a.startsAt.toISOString(),
        fields: {
          clientType: a.client.accountType,
          locationKind: a.locationKind,
          appointmentTypeId: a.typeId,
          confirmation: a.confirmedAt ? 'CONFIRMED' : 'PENDING',
          serviceKind: a.service?.kind ?? null,
          startsOn: dayIn(s, a.startsAt),
        },
      };
    });
  },
  // AU-F09: an open lead's next follow-up (its type and time), before or after it.
  'lead.follow_up_due': async (tx, s) => {
    const rows = await tx.lead.findMany({
      where: {
        businessId: s.businessId,
        status: { in: [...OPEN_LEAD] },
        archivedAt: null,
        nextActionAt: { not: null },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        status: true,
        source: true,
        clientId: true,
        nextActionAt: true,
        nextActionType: true,
        assignedUserId: true,
        tags: { select: { tagId: true } },
      },
      orderBy: [{ nextActionAt: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((l) => ({
      recordKind: 'lead',
      recordId: l.id,
      clientId: l.clientId,
      label: `${l.firstName} ${l.lastName}`.trim(),
      at: l.nextActionAt,
      occurrence: l.nextActionAt!.toISOString(),
      fields: {
        stage: l.status,
        source: l.source,
        followUpType: l.nextActionType,
        tags: l.tags.map((t) => t.tagId),
        assignedUserId: l.assignedUserId,
      },
    }));
  },
  // AU-F10: a form the client hasn't finished, by its due date.
  'intake.due': async (tx, s) => {
    const rows = await tx.intake.findMany({
      where: {
        businessId: s.businessId,
        status: { in: ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'] },
        dueOn: { not: null },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        status: true,
        dueOn: true,
        updatedAt: true,
        form: { select: { title: true } },
        engagement: {
          select: {
            clientId: true,
            client: { select: { accountType: true } },
            service: { select: { kind: true } },
          },
        },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((i) => ({
      recordKind: 'intake',
      recordId: i.id,
      clientId: i.engagement?.clientId ?? null,
      label: i.form.title,
      at: i.dueOn,
      occurrence: dayOf(i.dueOn!),
      changedAt: i.updatedAt,
      fields: {
        clientType: i.engagement?.client.accountType ?? null,
        status: i.status,
        serviceKind: i.engagement?.service.kind ?? null,
        dueOn: dayOf(i.dueOn!),
      },
    }));
  },
  // AU-F11: a document request still open (not submitted or completed), by its due date.
  'document.request_due': async (tx, s) => {
    const rows = await tx.documentRequestPacket.findMany({
      where: {
        businessId: s.businessId,
        status: 'OPEN',
        dueOn: { not: null },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        title: true,
        dueOn: true,
        updatedAt: true,
        clientId: true,
        engagement: { select: { service: { select: { kind: true } } } },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    const types = await clientTypes(
      tx,
      s.businessId,
      rows.map((p) => p.clientId),
    );
    return rows.map((p) => ({
      recordKind: 'document_request',
      recordId: p.id,
      clientId: p.clientId,
      label: p.title,
      at: p.dueOn,
      occurrence: dayOf(p.dueOn!),
      changedAt: p.updatedAt,
      fields: {
        clientType: types.get(p.clientId) ?? null,
        serviceKind: p.engagement.service.kind,
        dueOn: dayOf(p.dueOn!),
      },
    }));
  },
  // AU-F12: a return not yet transmitted, by its filing due date.
  'tax_return.due': async (tx, s) => {
    const rows = await tx.taxReturn.findMany({
      where: {
        businessId: s.businessId,
        archivedAt: null,
        dueOn: { not: null },
        workflowStatus: {
          in: [
            'IN_PREPARATION',
            'WAITING_ON_CLIENT',
            'READY_FOR_REVIEW',
            'READY_FOR_SIGNATURE',
            'READY_TO_FILE',
          ],
        },
        ...(s.recordId ? { id: s.recordId } : {}),
      },
      select: {
        id: true,
        clientId: true,
        taxYear: true,
        formType: true,
        workflowStatus: true,
        dueOn: true,
        updatedAt: true,
        client: { select: { accountType: true } },
      },
      orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
      take: s.limit ?? LIMIT,
    });
    return rows.map((r) => ({
      recordKind: 'tax_return',
      recordId: r.id,
      clientId: r.clientId,
      label: `${r.formType ?? 'Tax return'} ${r.taxYear}`,
      at: r.dueOn,
      occurrence: dayOf(r.dueOn!),
      changedAt: r.updatedAt,
      fields: {
        clientType: r.client.accountType,
        workflowStatus: r.workflowStatus,
        taxYear: r.taxYear,
        dueOn: dayOf(r.dueOn!),
      },
    }));
  },
  'integration.sync_completed': (tx, s) => syncRuns(tx, s, ['SUCCEEDED', 'PARTIAL']),
  'integration.sync_failed': (tx, s) => syncRuns(tx, s, ['FAILED']),
  'integration.reauthorization_needed': (tx, s) => syncRuns(tx, s, ['FAILED'], REAUTHORIZE),
  // AU-F30 to F32: the external outcomes members confirmed (automation_event_confirmations).
  ...Object.fromEntries(
    CONFIRMABLE_EVENTS.map((e) => [
      e.code,
      (tx: TxClient, s: Scope) => loadConfirmed(tx, e.code, s),
    ]),
  ),
  // AU-F08 to F14: the changes the source modules record in their audit log.
  ...Object.fromEntries(
    Object.entries(AUDIT_EVENTS).map(([code, spec]) => [
      code,
      (tx: TxClient, s: Scope) => loadAuditEvent(tx, spec, s),
    ]),
  ),
};

/**
 * Automations Review 3 R03: the bounded reader of "Provider event received" (the client events a
 * provider adapter's sync recorded). It is used only while the event is in the catalog, which is
 * while a registered adapter reports client events (catalog.ts `setProviderEventTypes`).
 */
export async function loadProviderEventCandidates(tx: TxClient, s: Scope): Promise<Candidate[]> {
  type ProviderEventRow = {
    id: string;
    connectionId: string;
    eventType: string;
    providerEventHash: string;
    receivedAt: Date;
    client: {
      id: string;
      displayName: string;
      accountType: string;
      status: string;
      assignedUserId: string | null;
      tags: { tagId: string }[];
    };
  };
  const filter = s.providerEventFilter;
  const where = {
    businessId: s.businessId,
    receivedAt: { gte: s.since, lte: s.now },
    ...(s.recordId ? { clientId: s.recordId } : {}),
    ...(s.occurrence ? { providerEventHash: s.occurrence } : {}),
    ...(filter?.connectionIds ? { connectionId: { in: filter.connectionIds } } : {}),
    ...(filter?.eventTypes ? { eventType: { in: filter.eventTypes } } : {}),
  };
  const select = {
    id: true,
    connectionId: true,
    eventType: true,
    providerEventHash: true,
    receivedAt: true,
    client: {
      select: {
        id: true,
        displayName: true,
        accountType: true,
        status: true,
        assignedUserId: true,
        tags: { select: { tagId: true } },
      },
    },
  } as const;
  const candidates = (rows: ProviderEventRow[]): Candidate[] =>
    rows.map((r) => ({
      recordKind: 'client',
      recordId: r.client.id,
      clientId: r.client.id,
      label: r.client.displayName,
      at: r.receivedAt,
      changedAt: r.receivedAt,
      occurrence: r.providerEventHash,
      fields: {
        clientType: r.client.accountType,
        status: r.client.status,
        tags: r.client.tags.map((t) => t.tagId),
        assignedUserId: r.client.assignedUserId,
        integrationConnectionId: r.connectionId,
        providerEventType: r.eventType,
      },
    }));

  let remaining = Math.min(
    Math.max(0, s.limit ?? PROVIDER_EVENT_SCAN_CAP),
    PROVIDER_EVENT_SCAN_CAP,
  );
  let cursor: { receivedAt: Date; id: string } | undefined;
  const selected: ProviderEventRow[] = [];
  while (remaining > 0) {
    const take = Math.min(PROVIDER_EVENT_PAGE_SIZE, remaining);
    const page = await tx.automationIntegrationEvent.findMany({
      where: cursor
        ? {
            ...where,
            OR: [
              { receivedAt: { lt: cursor.receivedAt } },
              { receivedAt: cursor.receivedAt, id: { lt: cursor.id } },
            ],
          }
        : where,
      select,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take,
    });
    selected.push(...page);
    if (s.stopProviderPageIfHandled && (await s.stopProviderPageIfHandled(candidates(page)))) break;
    if (page.length < take) break;
    const last = page.at(-1);
    if (!last) break;
    cursor = { receivedAt: last.receivedAt, id: last.id };
    remaining -= page.length;
  }
  return candidates(selected.reverse());
}

/**
 * The occurrences members confirmed for a confirmable event. Each row is one occurrence, keyed as
 * the engine keys runs, so provider evidence added to it later (AU-F32) never starts a second run.
 * Integration verified counts only rows with provider evidence, from when it arrived.
 */
async function loadConfirmed(tx: TxClient, event: string, s: Scope): Promise<Candidate[]> {
  const verifiedOnly = s.source === 'INTEGRATION_VERIFIED';
  const rows = await tx.automationEventConfirmation.findMany({
    where: {
      businessId: s.businessId,
      eventCode: event,
      ...(s.recordId ? { recordId: s.recordId } : {}),
      ...(s.recordId && s.occurrence
        ? { occurrenceKey: `${event}:${s.recordId}:${s.occurrence}` }
        : {}),
      ...(verifiedOnly
        ? { providerVerifiedAt: { gte: s.since, lte: s.now } }
        : { confirmedAt: { gte: s.since, lte: s.now } }),
    },
    select: {
      recordKind: true,
      recordId: true,
      occurrenceKey: true,
      clientId: true,
      confirmedAt: true,
      providerVerifiedAt: true,
      reference: true,
      client: {
        select: {
          displayName: true,
          accountType: true,
          status: true,
          assignedUserId: true,
          tags: { select: { tagId: true } },
        },
      },
    },
    // Automations Review 3 R01: the newest first, then in order (as loadAuditEvent reads).
    orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
    take: s.limit ?? LIMIT,
  });
  rows.reverse();
  return rows.map((r) => ({
    recordKind: r.recordKind,
    recordId: r.recordId,
    clientId: r.clientId,
    label: r.client?.displayName ?? r.recordKind,
    at: verifiedOnly ? r.providerVerifiedAt : r.confirmedAt,
    occurrence: r.occurrenceKey.slice(`${event}:${r.recordId}:`.length),
    fields: {
      clientType: r.client?.accountType ?? null,
      // Automations Review 3 R03: a custom event is named by its reference; a client's own event
      // carries the client's status, tags and assignee, as Clients' other events do.
      eventName: r.reference ?? null,
      ...(r.recordKind === 'client' && r.client
        ? {
            status: r.client.status,
            tags: r.client.tags.map((t) => t.tagId),
            assignedUserId: r.client.assignedUserId,
          }
        : {}),
    },
  }));
}

/** The events that have a loader: every event in the catalog must be one (no event without a source). */
export const LOADED_EVENTS: ReadonlySet<string> = new Set(Object.keys(LOADERS));

/** The candidates an event has now whose timing has come (conditions are tested by the caller). */
export async function loadCandidates(
  tx: TxClient,
  event: string,
  timing: Timing,
  scope: Scope,
): Promise<Candidate[]> {
  const load =
    LOADERS[event] ??
    (event === PROVIDER_EVENT && eventOf(event) ? loadProviderEventCandidates : undefined);
  if (!load) return [];
  const rows = await load(tx, scope);
  return withClientContext(
    tx,
    scope,
    rows.filter((c) =>
      timingHolds(
        timing,
        c.at,
        scope.now,
        scope.timezone,
        scope.calendar,
        DATE_EVENTS[event] !== undefined,
      ),
    ),
  );
}

/**
 * AU-F22: each candidate's client, in one read of the firm's clients: its status, tags, assigned
 * member, state, the day it was added and its last recorded activity. The event's own fields win
 * (a client's own event already has its status, tags and assignee under their usual names).
 */
async function withClientContext(tx: TxClient, s: Scope, rows: Candidate[]): Promise<Candidate[]> {
  const ids = [...new Set(rows.flatMap((c) => (c.clientId ? [c.clientId] : [])))];
  if (ids.length === 0) return rows;
  const byId = new Map<
    string,
    {
      id: string;
      status: string;
      assignedUserId: string | null;
      createdAt: Date;
      lastActivityAt: Date | null;
      tags: { tagId: string }[];
      profile: { state: string | null } | null;
    }
  >();
  // Audit and date-based triggers can return every row across many pages. Keep each context lookup
  // bounded so a busy firm's candidate list stays below PostgreSQL's bind parameter limit.
  for (let i = 0; i < ids.length; i += PAGE_SIZE) {
    const clients = await tx.client.findMany({
      where: { businessId: s.businessId, id: { in: ids.slice(i, i + PAGE_SIZE) } },
      select: {
        id: true,
        status: true,
        assignedUserId: true,
        createdAt: true,
        lastActivityAt: true,
        tags: { select: { tagId: true } },
        profile: { select: { state: true } },
      },
    });
    for (const client of clients) byId.set(client.id, client);
  }
  return rows.map((r) => {
    const c = r.clientId ? byId.get(r.clientId) : undefined;
    if (!c) return r;
    return {
      ...r,
      fields: {
        clientStatus: c.status,
        clientTags: c.tags.map((t) => t.tagId),
        clientAssignedUserId: c.assignedUserId,
        clientState: c.profile?.state?.toUpperCase() ?? null,
        clientCreatedOn: dayIn(s, c.createdAt),
        clientLastActivityOn: dayIn(s, c.lastActivityAt),
        ...r.fields,
      },
    };
  });
}

/** The sync errors only a new authorization fixes (integrations.service.ts marks them too). */
const REAUTHORIZE = ['authorization_expired', 'authorization_revoked', 'permission_missing'];

/**
 * Sync runs that finished (Integrations' own worker sets the status and the time), not a connection
 * test or a webhook delivery, which are runs of their own kind.
 */
async function syncRuns(
  tx: TxClient,
  s: Scope,
  statuses: ('SUCCEEDED' | 'PARTIAL' | 'FAILED')[],
  errorCodes?: string[],
): Promise<Candidate[]> {
  const rows = await tx.integrationSyncRun.findMany({
    where: {
      businessId: s.businessId,
      status: { in: statuses },
      entity: { notIn: ['test', 'webhook'] },
      finishedAt: { gte: s.since, lte: s.now },
      ...(errorCodes ? { errorCode: { in: errorCodes } } : {}),
      ...(s.recordId ? { connectionId: s.recordId } : {}),
      ...(rowId(s.occurrence) ? { id: rowId(s.occurrence)! } : {}),
    },
    select: {
      id: true,
      connectionId: true,
      status: true,
      finishedAt: true,
      connection: { select: { provider: true } },
    },
    // Automations Review 3 R01: the newest first, then in order (as loadAuditEvent reads).
    orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
    take: s.limit ?? LIMIT,
  });
  rows.reverse();
  return rows.map((r) => ({
    recordKind: 'integration_connection',
    recordId: r.connectionId,
    clientId: null,
    label: providerName(r.connection.provider),
    at: r.finishedAt,
    occurrence: r.id,
    fields: { provider: r.connection.provider, syncStatus: r.status },
  }));
}

/** What an action needs to write its words: the client's name and the record's label. */
export async function loadRecordContext(
  tx: TxClient,
  businessId: string,
  clientId: string | null,
): Promise<{ clientName: string; clientFirstName: string; accountType: string | null } | null> {
  if (!clientId) return null;
  const c = await tx.client.findFirst({
    where: { businessId, id: clientId },
    select: { displayName: true, accountType: true, profile: { select: { firstName: true } } },
  });
  if (!c) return null;
  return {
    clientName: c.displayName,
    clientFirstName: c.profile?.firstName ?? c.displayName.split(' ')[0] ?? c.displayName,
    accountType: c.accountType,
  };
}
