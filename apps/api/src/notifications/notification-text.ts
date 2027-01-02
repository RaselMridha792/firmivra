import {
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_EVENTS,
  type NotificationCategory,
  type NotificationEvent,
} from '@firmivra/types';

/**
 * How a notification reads (R6 step 7). The helper stores a small payload of safe values taken
 * from the record (names, titles, dates, invoice numbers); the title and body are made from it
 * when read, per event and side. Never a file name, an amount, a message's or a note's text.
 */

export type Side = 'client' | 'staff';
/** The stored payload: short strings and numbers only. */
export type Payload = Record<string, string | number | null>;

/**
 * `notifications.type` allows lower-case words joined by dots and underscores only
 * (`notifications_type_key`), so an event's hyphens are stored as underscores:
 * `document-request.accepted` is `document_request.accepted`.
 */
export const storedType = (event: NotificationEvent): string => event.replaceAll('-', '_');

const EVENT_OF_TYPE = new Map(
  (Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[]).map((e) => [storedType(e), e]),
);

/** The event a stored type names, or null for one this API does not know (yet). */
export const eventOfType = (type: string): NotificationEvent | null =>
  EVENT_OF_TYPE.get(type) ?? null;

const text = (p: Payload, key: string): string | null => {
  const value = p[key];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** `Oct 31, 2026` from `2026-10-31`. */
function calendarDay(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** `Oct 20, 2026, 9:30 AM` in the firm's time zone. */
function dateTime(value: string | null, timeZone: string | null): string | null {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
  try {
    return at.toLocaleString('en-US', { ...options, timeZone: timeZone ?? 'America/New_York' });
  } catch {
    return at.toLocaleString('en-US', { ...options, timeZone: 'America/New_York' });
  }
}

/** `IN_PROGRESS` reads `In progress`. */
const statusText = (value: string | null) =>
  value ? value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ') : null;

/** `title, due Oct 31, 2026`, `title`, or the fallback. */
function withDue(p: Payload, fallback: string): string {
  const title = text(p, 'title') ?? fallback;
  const due = calendarDay(text(p, 'dueOn'));
  return due ? `${title}, due ${due}` : title;
}

/** Staff items start with the client's name when the record has one. */
const forClient = (p: Payload, line: string) => {
  const client = text(p, 'client');
  return client ? `${client}: ${line}` : line;
};
/** The client's name to start a sentence with. */
const who = (p: Payload) => text(p, 'client') ?? 'A client';

type Text = { title: string; body: string };
type Writer = (p: Payload, side: Side) => Text;

const appointment =
  (title: string): Writer =>
  (p, side) => {
    const when = dateTime(text(p, 'startsAt'), text(p, 'timeZone'));
    const line = [text(p, 'title') ?? 'Appointment', when].filter(Boolean).join(', ');
    if (side === 'staff') return { title, body: forClient(p, line) };
    // Appointments Review 2 (B7, B9): the client's item carries the firm's note and the
    // instructions shown in the portal, when the notice has them.
    const instructions = text(p, 'instructions');
    const words = [text(p, 'note'), instructions ? `Instructions: ${instructions}` : null]
      .filter(Boolean)
      .join(' ');
    return { title, body: words ? `${line}. ${words}` : line };
  };

const TEXT: Record<NotificationEvent, Writer> = {
  'document.requested': (p) => ({
    title: 'New document request',
    body: withDue(p, 'A document'),
  }),
  'document-request.accepted': (p) => ({
    title: 'Document accepted',
    body: text(p, 'title') ?? 'Your document was accepted.',
  }),
  'document-request.rejected': (p) => ({
    title: 'Please upload again',
    body: withDue(p, 'A requested document'),
  }),
  'document-request.submitted': (p) => ({
    title: 'Document received',
    body: forClient(p, text(p, 'title') ?? 'A requested document was uploaded.'),
  }),
  'document-request.not-available': (p) => ({
    title: 'Document not available',
    body: forClient(p, text(p, 'title') ?? 'The client does not have a requested document.'),
  }),
  'document.shared': () => ({
    title: 'New document',
    body: 'Your firm shared a document with you.',
  }),
  'document.uploaded': (p) => ({
    title: 'New document',
    body: `${who(p)} uploaded a document.`,
  }),
  'intake.sent': (p) => ({ title: 'New intake form', body: withDue(p, 'An intake form') }),
  'intake.reminder': (p) => ({
    title: 'Intake form reminder',
    body: `${withDue(p, 'An intake form')} is waiting for you.`,
  }),
  'intake.expiring': (p) => ({
    title: 'Intake form expiring',
    body: forClient(p, `${text(p, 'title') ?? 'An intake form'} expires soon`),
  }),
  'intake.submitted': (p) => ({
    title: 'Intake form submitted',
    body: forClient(p, text(p, 'title') ?? 'An intake form'),
  }),
  'engagement.status-changed': (p, side) => {
    const status = statusText(text(p, 'status'));
    const line = [text(p, 'title') ?? 'A service', status].filter(Boolean).join(': ');
    return { title: 'Service updated', body: side === 'staff' ? forClient(p, line) : line };
  },
  // BK-CP2: the service's name only, never the report's figures or file.
  'report.published': (p) => ({
    title: 'New report',
    body: `A new report is ready${text(p, 'title') ? ` for ${text(p, 'title')}` : ''}. Open the service to see it.`,
  }),
  // Payroll Review 3 Flow-N8: never an amount, a worker's name or the file.
  'payroll-report.published': () => ({
    title: 'New payroll report',
    body: 'Your firm shared a new payroll report with you. Open Documents to see it.',
  }),
  // BK-CP3: the service's name only, never the terms' figures.
  'bookkeeping-terms.sent': (p) => ({
    title: 'Terms to review',
    body: `New terms${text(p, 'title') ? ` for ${text(p, 'title')}` : ''} are waiting for your answer. Open My Services to read them.`,
  }),
  'bookkeeping-terms.client-accepted': (p) => ({
    title: 'Terms accepted',
    body: forClient(
      p,
      `${text(p, 'title') ?? 'Bookkeeping'}: the terms were accepted in the portal.`,
    ),
  }),
  'bookkeeping-terms.client-declined': (p) => ({
    title: 'Terms declined',
    body: forClient(
      p,
      `${text(p, 'title') ?? 'Bookkeeping'}: the terms were declined in the portal and are back to draft.`,
    ),
  }),
  // CP-3d: the announcement's title only (filled for the client), never its text.
  'announcement.published': (p) => ({
    title: 'New announcement',
    body: text(p, 'title') ?? 'Your firm posted an announcement.',
  }),
  // Firm Sign Review 3 (FS-R31): the last required signature, not a partial one.
  'esign.completed': (p) => ({
    title: 'Signature request completed',
    body: `${text(p, 'title') ?? 'A document'}${text(p, 'client') ? ` for ${text(p, 'client')}` : ''} was signed.`,
  }),
  'tax-return.status-changed': (p) => {
    const year = p['taxYear'];
    const form = text(p, 'formType');
    const what = [typeof year === 'number' ? String(year) : null, form, 'tax return']
      .filter(Boolean)
      .join(' ');
    const status = statusText(text(p, 'status'));
    return { title: 'Tax return updated', body: status ? `${what}: ${status}` : what };
  },
  // Review 3 Missing 05/06: "We received your intake form for your 2025 1040 tax return."
  'tax-return.intake-received': (p) => {
    const year = p['taxYear'];
    const form = text(p, 'formType');
    const what = [typeof year === 'number' ? String(year) : null, form, 'tax return']
      .filter(Boolean)
      .join(' ');
    return {
      title: 'Intake form received',
      body: `We received your intake form for your ${what}.`,
    };
  },
  'client.signup-submitted': (p) => ({
    title: 'New client sign-up',
    body: `${text(p, 'name') ?? 'A new client'} is waiting for approval.`,
  }),
  'client.portal-cancelled': (p) => ({
    title: 'Client portal turned off',
    body: `${text(p, 'name') ?? 'A client'} turned off their client portal login. Their records are kept.`,
  }),
  'message.received': (p, side) => ({
    title: 'New message',
    body: side === 'staff' ? `${who(p)} sent a message.` : 'You have a new message.',
  }),
  'client-note.reminder': () => ({
    title: 'Note reminder',
    body: 'You asked to be reminded about one of your notes.',
  }),
  'appointment.booked': appointment('Appointment booked'),
  'appointment.changed': appointment('Appointment changed'),
  'appointment.reminder': appointment('Appointment reminder'),
  'appointment.cancelled': appointment('Appointment cancelled'),
  // Appointments A3 (R55): staff decide on the appointment's own page.
  'appointment.waitlist-requested': appointment('Earlier time requested'),
  // Client Portal Review 3 R17: the client accepted the firm's invitation.
  'appointment.confirmed': appointment('Appointment confirmed by the client'),
  // Appointments A3 (R55): the offered time is in the portal and the email.
  'appointment.waitlist-offer': (p) => {
    const when = dateTime(text(p, 'startsAt'), text(p, 'timeZone'));
    return {
      title: 'Earlier time available',
      body: when
        ? `An earlier time opened for your appointment on ${when}. Open Appointments to take it.`
        : 'An earlier time opened for your appointment. Open Appointments to take it.',
    };
  },
  'invoice.sent': (p) => ({
    title: 'New invoice',
    body: text(p, 'number') ? `Invoice ${text(p, 'number')}` : 'You have a new invoice.',
  }),
  // I-C02, I-N04: the invoice's number and its due date, never an amount.
  'invoice.reminder': (p) => ({
    title: 'Invoice reminder',
    body: withDue(p, text(p, 'number') ? `Invoice ${text(p, 'number')}` : 'An invoice'),
  }),
  'invoice.overdue': (p) => {
    const invoice = text(p, 'number') ? `Invoice ${text(p, 'number')}` : 'An invoice';
    const due = calendarDay(text(p, 'dueOn'));
    return {
      title: 'Invoice overdue',
      body: due ? `${invoice} was due ${due}.` : `${invoice} is overdue.`,
    };
  },
  'payment.received': (p, side) => {
    const invoice = text(p, 'number') ? `invoice ${text(p, 'number')}` : 'an invoice';
    return {
      title: 'Payment received',
      body:
        side === 'staff'
          ? `${who(p)} paid ${invoice}.`
          : `Thank you. Your payment for ${invoice} was received.`,
    };
  },
  // Q23 (IP-041): a bank payment the bank did not complete.
  'payment.failed': (p, side) => {
    const invoice = text(p, 'number') ? `invoice ${text(p, 'number')}` : 'an invoice';
    return {
      title: 'Payment did not go through',
      body:
        side === 'staff'
          ? `${who(p)}'s bank payment for ${invoice} did not go through. The invoice is still open.`
          : `Your bank did not complete your payment for ${invoice}. The invoice is still open: pay it again.`,
    };
  },
  // Q23 (IP-041): a dispute of a Stripe payment, for the firm only.
  'payment.disputed': (p) => {
    const invoice = text(p, 'number') ? `invoice ${text(p, 'number')}` : 'an invoice';
    return {
      title: 'Payment disputed',
      body: `${who(p)} disputed a payment for ${invoice} with their bank. Answer it in Stripe.`,
    };
  },
  'payment.dispute-closed': (p) => {
    const invoice = text(p, 'number') ? `invoice ${text(p, 'number')}` : 'an invoice';
    return {
      title: 'Dispute closed',
      body: `The dispute of ${who(p)}'s payment for ${invoice} is closed. Stripe shows how it ended.`,
    };
  },
  // A real package order, for the firm: the package and the client, never an amount.
  'package-order.placed': (p) => ({
    title: 'New package order',
    body: `${who(p)} ordered ${text(p, 'package') ?? 'a package'}.${text(p, 'number') ? ` Invoice ${text(p, 'number')}.` : ''}`,
  }),
  'account.password-changed': () => ({
    title: 'Password changed',
    body: "Your password was changed. If this wasn't you, contact your firm right away.",
  }),
  // SM33: two-factor sign-in reset by an Owner, or set up by the member.
  'account.mfa-reset': () => ({
    title: 'Two-factor sign-in reset',
    body: "Your two-factor sign-in was reset. Set it up again when you next sign in. If you didn't expect this, contact your firm right away.",
  }),
  'account.mfa-enrolled': () => ({
    title: 'Two-factor sign-in set up',
    body: "Two-factor sign-in was set up on your account. If this wasn't you, contact your firm right away.",
  }),
  'staff.joined': (p) => ({
    title: 'New team member',
    body: `${text(p, 'name') ?? 'A new member'} joined the team.`,
  }), // A rule's Notify staff (R55): the rule's name is the firm's own words; the client's name when
  // the run has a client.
  'automation.notice': (p) => ({
    title: 'Automation notice',
    body: forClient(p, text(p, 'title') ?? 'A rule ran.'),
  }),
  // Reports Review 3 row 02: the report's name and dates, never a figure.
  'report.scheduled': (p) => {
    const from = calendarDay(text(p, 'from'));
    const to = calendarDay(text(p, 'to'));
    return {
      title: 'Scheduled report ready',
      body: `${text(p, 'title') ?? 'A report'}${from && to ? `, ${from} to ${to}` : ''}`,
    };
  },
  // Tasks T-D12: the task's title and when it is due (its time, when it has one).
  'task.reminder': (p) => {
    const at = dateTime(text(p, 'dueAt'), text(p, 'timeZone'));
    const title = text(p, 'title') ?? 'A task';
    return { title: 'Task reminder', body: at ? `${title}, due ${at}` : withDue(p, 'A task') };
  },
  // Q36 T-C01 and T-C02: the task's title only; never the comment's words.
  'task.acknowledgement-reminder': (p) => ({
    title: 'Acknowledgment pending',
    body: `${text(p, 'title') ?? 'A task'}: the assignment has not been acknowledged yet.`,
  }),
  'task.acknowledged': (p) => ({
    title: 'Task acknowledged',
    body: `${text(p, 'title') ?? 'A task'} was acknowledged by its assignee.`,
  }),
  'task.comment': (p) => ({
    title: 'New task comment',
    body: `New comment on ${text(p, 'title') ?? 'a task'}.`,
  }),
  // P4-8: the plan's name and its client, never what the client wrote (the plan shows it).
  'tax-plan.client-request': (p) => ({
    title: 'Client request on a tax plan',
    body: forClient(
      p,
      `${text(p, 'title') ?? 'A tax plan'}: a question or request from the portal.`,
    ),
  }),
  'tax-plan.client-approved': (p) => ({
    title: 'Tax plan approved',
    body: forClient(p, `${text(p, 'title') ?? 'A tax plan'} was approved in the portal.`),
  }),
  // Review 3 (R11-R12): the plan's name and its client, as the other tax plan items.
  'tax-plan.review-requested': (p) => ({
    title: 'Tax plan sent for your review',
    body: forClient(p, `${text(p, 'title') ?? 'A tax plan'} is waiting for your internal review.`),
  }),
  // Settings AV-12: whose time and when, in the firm's zone; the reason stays on the page. Time off
  // is in whole days, and a block saved around appointments says the whole time asked for.
  'blocked-time.created': (p) => {
    const who = text(p, 'member') ?? 'The whole firm';
    const span = (from: string | null, to: string | null) =>
      [...new Set([from, to])].filter(Boolean).join(' to ');
    const first = calendarDay(text(p, 'firstDay'));
    if (first)
      return {
        title: 'Time off added',
        body: `${who}: ${span(first, calendarDay(text(p, 'lastDay')))}.`,
      };
    const at = (key: string) => dateTime(text(p, key), text(p, 'timeZone'));
    const free = at('freeFrom');
    return {
      title: 'Time blocked',
      body: free
        ? `${who}: the free time from ${span(free, at('freeTo'))}.`
        : `${who}: ${span(at('startsAt'), at('endsAt'))}.`,
    };
  },
  // B10: the business plan's name and its client.
  'advisory-plan.client-approved': (p) => ({
    title: 'Business plan approved',
    body: forClient(p, `${text(p, 'title') ?? 'A business plan'} was approved in the portal.`),
  }),
  // Tasks T-D15: the series' title; the series page says which occurrence and why.
  'task.series-failed': (p) => ({
    title: 'Recurring task not created',
    body: `${text(p, 'title') ?? 'A recurring task'}: a task could not be created after several tries. Open the series to see why.`,
  }),
  // Integrations Review 3 (R07, O13): the tool the firm asked for and its new status, in plain
  // words; the requester, Owners and Admins read the same.
  'integration-request.decided': (p) => {
    const tool = text(p, 'title') ?? 'the tool you asked for';
    // Octavia (Dec 24): the final words are Available or Unavailable.
    const [title, status] =
      text(p, 'status') === 'DECLINED'
        ? ['Integration unavailable', 'is Unavailable']
        : text(p, 'status') === 'REVIEWING'
          ? ['Integration request under review', 'is now Under Review']
          : ['Integration available', 'is now Available'];
    return { title, body: `Your firm's integration request for ${tool} ${status}.` };
  },
  // Compliance Review 3 (Send Reminder Now): the deadline's name, its official due date and, for
  // the member, the client.
  'compliance-deadline.reminder': (p) => ({
    title: 'Compliance reminder',
    body: forClient(p, withDue(p, 'A compliance deadline')),
  }),
  'compliance-deadline.client-reminder': (p) => ({
    title: 'Deadline reminder',
    body: withDue(p, 'A deadline'),
  }),
  'compliance-deadline.past-due': (p) => ({
    title: 'Past due deadline',
    body: forClient(p, `${text(p, 'title') ?? 'A compliance deadline'} is past due`),
  }),
  'compliance-deadline.created': (p) => ({
    title: 'New compliance deadline',
    body: forClient(p, withDue(p, 'A compliance deadline')),
  }),
  // Tax Planning Review 2 (Project Deadlines): the deadline's name and when it is due.
  'project-deadline.reminder': (p) => {
    const title = text(p, 'title') ?? 'A project deadline';
    const due = dateTime(text(p, 'dueAt'), text(p, 'timeZone'));
    return { title: 'Deadline reminder', body: due ? `${title}, due ${due}` : title };
  },
};

/**
 * The title and body of a stored notification. An event this API does not know gets a plain line
 * for its category, never the raw payload.
 */
export function notificationText(
  type: string,
  category: NotificationCategory,
  payload: unknown,
  side: Side,
): Text {
  const event = eventOfType(type);
  const p =
    typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? (payload as Payload)
      : {};
  if (event) return TEXT[event](p, side);
  return { title: NOTIFICATION_CATEGORY_LABELS[category], body: 'You have a new notification.' };
}
