import type {
  MyAppointment,
  MyDocumentRequest,
  MyIntakeListItem,
  MyInvoice,
  MyMessageThread,
  MyPayrollConfirmation,
  MyRequestPacketRow,
} from '@firmivra/types';

/** One line of Needs Your Attention: what it is, where it opens, and when it is due. */
export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  href: string;
  action: string;
  /** A calendar date (YYYY-MM-DD), or null when the item has none. */
  dueOn: string | null;
  overdue: boolean;
  /**
   * Client Portal Review 3 R01: an item whose action is done or closed, kept on View Items under
   * its status (never on Home's Needs Your Attention). Absent while the client still has to act.
   */
  resolved?: Resolution;
}

/** What became of a done item: the client sent it, the firm finished it, or it was closed. */
export type Resolution = 'submitted' | 'completed' | 'canceled';

export interface AttentionSources {
  slug: string;
  invoices: readonly MyInvoice[];
  requests: readonly MyDocumentRequest[];
  packets: readonly MyRequestPacketRow[];
  intakes: readonly MyIntakeListItem[];
  appointments: readonly MyAppointment[];
  threads: readonly MyMessageThread[];
  /** Payroll Review 3 Flow-N3: the pay periods the firm asked this client to confirm. */
  confirmations?: readonly MyPayrollConfirmation[];
  /**
   * Client Portal Review 3 R16: the time zone the client sees appointments in (as on Appointments).
   * An appointment's date is its date there, not in UTC, which is the next day late in a US evening.
   */
  timeZone?: string;
}

/** Today's date where the person is (toISOString would give tomorrow late in the US evening). */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The date (YYYY-MM-DD) of a moment in a time zone; the device's own when none is given. */
export function dayIn(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', timeZone ? { timeZone } : {}).format(new Date(iso));
}

/** Today's date (YYYY-MM-DD) in a time zone; the device's own when none is given. */
export function todayIn(timeZone?: string, now = new Date()): string {
  return dayIn(now.toISOString(), timeZone);
}

/** Whole days from `today` to `date` (both YYYY-MM-DD); negative once it has passed. */
export function daysUntil(date: string, today: string): number {
  const at = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((at(date.slice(0, 10)) - at(today)) / 86_400_000);
}

/** Jan 4, 2027: a calendar date as itself, in any time zone. */
const calendarDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

const INTAKE_OPEN: ReadonlySet<string> = new Set(['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION']);

/**
 * Where an item stands for the order: 0 overdue, 1 due within a day, 2 due later, 3 no due date.
 * Client Portal Review 3 R01: overdue and due-within-a-day items come first.
 */
function urgency(item: AttentionItem, today: string): number {
  if (item.overdue) return 0;
  if (!item.dueOn) return 3;
  const days = daysUntil(item.dueOn, today);
  if (days < 0) return 0;
  if (days <= 1) return 1;
  return 2;
}

/** Client Portal Review 3 R01: where an item stands, for View Items' filter. */
export type AttentionStatus = 'overdue' | 'due-soon' | 'open' | Resolution;

/** A filter: one status, every item still needing action, or everything. */
export type AttentionFilter = 'all' | 'needs-action' | AttentionStatus;

/**
 * View Items' filter, All first (the default): the items still needing action (and how urgent
 * they are), then the done ones by what became of them (R01: keep submitted, completed and
 * canceled items, with an action-status filter).
 */
export const ATTENTION_FILTERS: readonly (readonly [AttentionFilter, string])[] = [
  ['all', 'All'],
  ['needs-action', 'Needs action'],
  ['overdue', 'Overdue'],
  ['due-soon', 'Due within a day'],
  ['open', 'Not due yet'],
  ['submitted', 'Submitted'],
  ['completed', 'Completed'],
  ['canceled', 'Canceled or expired'],
];

/** Overdue, due within a day or not due yet (a later due date, or none); else what became of it. */
export function attentionStatus(item: AttentionItem, today: string): AttentionStatus {
  if (item.resolved) return item.resolved;
  const u = urgency(item, today);
  return u === 0 ? 'overdue' : u === 1 ? 'due-soon' : 'open';
}

/** Whether an item shows under a filter. */
export function matchesFilter(item: AttentionItem, filter: AttentionFilter, today: string) {
  if (filter === 'all') return true;
  if (filter === 'needs-action') return !item.resolved;
  return attentionStatus(item, today) === filter;
}

/** The filter in the address (`?status=`), or All for anything else. */
export function attentionFilter(value: string | null | undefined): AttentionFilter {
  return ATTENTION_FILTERS.find(([id]) => id === value)?.[0] ?? 'all';
}

/**
 * Every open thing the client has to act on, most urgent first: unpaid invoices, documents the
 * firm asked for (a request packet opens itself), intake forms to fill in or correct,
 * appointments to confirm and unread messages. Each opens the exact item where the portal has a
 * page for it.
 */
export function attentionItems(sources: AttentionSources, today: string): AttentionItem[] {
  const { slug } = sources;
  const items: AttentionItem[] = [];

  // Payroll Review 3 Flow-N3: a pay period waiting for this login's answer (a Spouse login reads
  // only, so it is not asked). It has no due date: the firm sets its own cutoff.
  for (const c of sources.confirmations ?? []) {
    if (c.status !== 'AWAITING' || !c.canAnswer) continue;
    items.push({
      key: `payroll-period:${c.id}`,
      title: 'Confirm your pay period',
      detail: `${c.clientName}: ${calendarDay(c.periodStart)} to ${calendarDay(c.periodEnd)}, pay date ${calendarDay(c.payDate)}`,
      href: `/${slug}/home#pay-period-confirmation`,
      action: 'Answer',
      dueOn: null,
      overdue: false,
    });
  }

  for (const i of sources.invoices) {
    if (i.status === 'PAID' || i.status === 'CANCELED' || i.balanceDueCents <= 0) continue;
    if (i.status === 'UPCOMING') continue;
    items.push({
      key: `invoice:${i.id}`,
      title: `Invoice ${i.number}`,
      detail: i.title,
      href: `/${slug}/invoices/${i.id}`,
      action: i.canPay ? 'Pay Now' : 'View',
      dueOn: i.dueOn,
      overdue: i.overdue,
    });
  }

  for (const p of sources.packets) {
    if (p.status !== 'OPEN') continue;
    items.push({
      key: `packet:${p.id}`,
      title: `${p.reference}: ${p.title}`,
      detail: 'Documents requested by your firm',
      href: `/${slug}/requests/${p.id}`,
      action: 'Upload',
      dueOn: p.dueOn,
      overdue: p.overdue,
    });
  }

  for (const r of sources.requests) {
    // A packet's items show as their packet.
    if (r.packet) continue;
    if (r.status !== 'REQUESTED' && r.status !== 'REJECTED') continue;
    items.push({
      key: `request:${r.id}`,
      title: r.title,
      detail:
        r.status === 'REJECTED'
          ? 'Your firm asked for a new file'
          : 'Document requested by your firm',
      // Client Portal Review 3 R02: opens this request's upload, not the Documents page.
      href: `/${slug}/documents?request=${r.id}`,
      action: 'Upload',
      dueOn: r.dueOn,
      overdue: false,
    });
  }

  for (const f of sources.intakes) {
    if (!INTAKE_OPEN.has(f.status)) continue;
    items.push({
      key: `intake:${f.id}`,
      title: f.title,
      detail:
        f.status === 'NEEDS_CORRECTION'
          ? 'Your firm asked for changes'
          : f.status === 'IN_PROGRESS'
            ? 'Intake form started, not submitted yet'
            : 'Intake form to fill in',
      href: `/${slug}/intake/${f.id}`,
      action: f.status === 'SENT' ? 'Start' : 'Continue',
      dueOn: f.dueOn,
      overdue: false,
    });
  }

  for (const a of sources.appointments) {
    if (a.status !== 'SCHEDULED' || !a.needsConfirmation) continue;
    items.push({
      key: `appointment:${a.id}`,
      title: `Confirm your ${a.type?.name ?? 'appointment'}`,
      detail: `With ${a.staffName}`,
      href: `/${slug}/appointments?action=view&id=${a.id}`,
      action: 'View',
      dueOn: dayIn(a.startsAt, sources.timeZone),
      overdue: false,
    });
  }

  for (const t of sources.threads) {
    if (t.unreadCount <= 0) continue;
    items.push({
      key: `thread:${t.id}`,
      title: t.subject,
      detail: `${t.unreadCount} unread ${t.unreadCount === 1 ? 'message' : 'messages'}`,
      // Client Portal Review 3 R02: opens this conversation, not the list.
      href: `/${slug}/messages?thread=${t.id}`,
      action: 'Read',
      dueOn: null,
      overdue: false,
    });
  }

  return items
    .map((item, n) => ({ item, n, u: urgency(item, today) }))
    .sort(
      (a, b) =>
        a.u - b.u ||
        (a.item.dueOn ?? '').localeCompare(b.item.dueOn ?? '') ||
        // Same urgency and date: the order they were gathered in.
        a.n - b.n,
    )
    .map((x) => x.item);
}

const INVOICE_DONE: Readonly<Record<string, Resolution>> = {
  PAID: 'completed',
  CANCELED: 'canceled',
};
const PACKET_DONE: Readonly<Record<string, Resolution>> = {
  SUBMITTED: 'submitted',
  COMPLETED: 'completed',
  CANCELLED: 'canceled',
};
const REQUEST_DONE: Readonly<Record<string, Resolution>> = {
  SUBMITTED: 'submitted',
  NOT_AVAILABLE: 'submitted',
  ACCEPTED: 'completed',
  CANCELLED: 'canceled',
};
const INTAKE_DONE: Readonly<Record<string, Resolution>> = {
  SUBMITTED: 'submitted',
  UNDER_REVIEW: 'submitted',
  COMPLETED: 'completed',
  EXPIRED: 'canceled',
  ARCHIVED: 'canceled',
};
const RESOLVED_TEXT: Readonly<Record<Resolution, string>> = {
  submitted: 'Sent to your firm',
  completed: 'Done',
  canceled: 'Closed',
};
const RESOLVED_ORDER: Readonly<Record<Resolution, number>> = {
  submitted: 0,
  completed: 1,
  canceled: 2,
};

/**
 * Client Portal Review 3 R01: the items whose action is done or closed, for View Items' All and
 * status filters: paid or canceled invoices, sent or finished document requests and packets, and
 * submitted, completed or expired intake forms. Submitted first, then completed, then canceled;
 * each opens the same page as when it was pending.
 */
export function resolvedItems(sources: AttentionSources): AttentionItem[] {
  const { slug } = sources;
  const items: AttentionItem[] = [];
  const add = (resolved: Resolution | undefined, item: Omit<AttentionItem, 'resolved'>) => {
    if (resolved)
      items.push({ ...item, resolved, detail: `${item.detail} · ${RESOLVED_TEXT[resolved]}` });
  };
  for (const i of sources.invoices) {
    add(INVOICE_DONE[i.status], {
      key: `invoice:${i.id}`,
      title: `Invoice ${i.number}`,
      detail: i.title,
      href: `/${slug}/invoices/${i.id}`,
      action: 'View',
      dueOn: null,
      overdue: false,
    });
  }
  for (const p of sources.packets) {
    add(PACKET_DONE[p.status], {
      key: `packet:${p.id}`,
      title: `${p.reference}: ${p.title}`,
      detail: 'Documents requested by your firm',
      href: `/${slug}/requests/${p.id}`,
      action: 'View',
      dueOn: null,
      overdue: false,
    });
  }
  for (const r of sources.requests) {
    if (r.packet) continue;
    add(REQUEST_DONE[r.status], {
      key: `request:${r.id}`,
      title: r.title,
      detail: 'Document requested by your firm',
      href: `/${slug}/documents?request=${r.id}`,
      action: 'View',
      dueOn: null,
      overdue: false,
    });
  }
  for (const f of sources.intakes) {
    add(INTAKE_DONE[f.status], {
      key: `intake:${f.id}`,
      title: f.title,
      detail: 'Intake form',
      href: `/${slug}/intake/${f.id}`,
      action: 'View',
      dueOn: null,
      overdue: false,
    });
  }
  return items
    .map((item, n) => ({ item, n }))
    .sort(
      (a, b) =>
        RESOLVED_ORDER[a.item.resolved ?? 'submitted'] -
          RESOLVED_ORDER[b.item.resolved ?? 'submitted'] || a.n - b.n,
    )
    .map((x) => x.item);
}
