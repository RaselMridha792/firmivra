import { FirmSlug } from '../schemas.js';
import { NotificationTarget, type NotificationTargetKind } from './schemas.js';

/** The site the bell is on: the firm workspace, or one firm's portal (`/{firmSlug}/...`). */
export type NotificationSite = { site: 'firm' } | { site: 'portal'; firmSlug: string };

/** Firm site pages, by kind: under the client's record when the record has a client. */
const FIRM: Record<NotificationTargetKind, ((clientId: string) => string) | string | null> = {
  document: (c) => `/clients/${c}/documents`,
  document_request: (c) => `/clients/${c}/documents`,
  intake: (c) => `/clients/${c}`,
  engagement: (c) => `/clients/${c}`,
  // By its own id (below): the bookkeeping client's Terms page.
  bookkeeping_client: null,
  tax_return: (c) => `/clients/${c}`,
  message_thread: (c) => `/clients/${c}/messages`,
  invoice: (c) => `/clients/${c}/invoices`,
  // By its own id (below): the appointment itself.
  appointment: null,
  client_account: '/sign-ups',
  membership: '/team',
  // The client's private notes never reach the firm; the member's own account has no page yet.
  client_note_reminder: null,
  user: null,
  // By its own id (below): the run in Automations > Logs.
  automation_run: null,
  // Below: Tax Planning > Project Deadlines.
  project_deadline: null,
  // By its own id (below): the task itself.
  task: null,
  task_series: null,
  // By its own id (below): the plan's review step.
  tax_plan: null,
  advisory_plan: null,
  blocked_time: null,
  // CP-3d: announcements are the portal's.
  announcement: null,
  // Firm Sign Review 3: the request detail page, by its own id (below).
  esign_request: null,
  // Client Portal Review 3 R15: the client's own page.
  client: (c) => `/clients/${c}`,
  // Integrations Review 3 (R07): the firm's My requests, where the request shows its status.
  integration_request: '/integrations/requests',
  // By its own id (below): the run itself.
  report_run: null,
  // By its own id (below): the deadline itself.
  compliance_deadline: null,
};

/** Portal pages, by kind, after `/{firmSlug}`. */
const PORTAL: Record<NotificationTargetKind, string | null> = {
  document: '/documents',
  document_request: '/documents',
  intake: '/intake',
  engagement: '/services',
  // BK-CP3: the client's own answer to its terms notifies the firm only.
  bookkeeping_client: null,
  tax_return: '/taxes',
  message_thread: '/messages',
  client_note_reminder: '/messages',
  appointment: '/appointments',
  invoice: '/invoices',
  user: '/profile',
  // A sign-up waiting and the firm's team are the firm's business.
  client_account: null,
  membership: null,
  automation_run: null,
  // A member's own deadline is the firm's business.
  project_deadline: null,
  // A task's reminder is the firm's business.
  task: null,
  task_series: null,
  // P4-8: the client's own request or approval notifies the firm only.
  tax_plan: null,
  // B10: likewise, the client's approval of a business plan.
  advisory_plan: null,
  blocked_time: null,
  // CP-3d: the Announcements page, where every live one shows in full.
  announcement: '/announcements',
  // A completed request is the firm's; the portal has no page for this kind.
  esign_request: null,
  // R15: a client record is the firm's page.
  client: null,
  // Integrations Review 3: a firm's request to Firmivra is the firm's business.
  integration_request: null,
  // Reports Review 3: the firm's own report.
  report_run: null,
  // The portal has no page for one deadline: its reminder opens the client's home.
  compliance_deadline: '/home',
};

/**
 * Where opening a notification goes on this site (a public path such as
 * `/clients/{id}/documents` or `/lvp/documents`), or null when the site has no page for it (show
 * the item without a link). Built only from the target's kind and ids, never from text the API
 * sends, so a link always stays on the site. A target that does not parse also gives null.
 */
export function notificationLink(target: unknown, where: NotificationSite): string | null {
  const parsed = NotificationTarget.safeParse(target);
  if (!parsed.success) return null;
  const { kind, id, clientId } = parsed.data;
  if (where.site === 'portal') {
    const slug = FirmSlug.safeParse(where.firmSlug);
    if (!slug.success) return null;
    // An intake opens that exact form, the version sent (Intake Forms Review Two, ACCESS-01); its
    // page checks the client's access again.
    if (kind === 'intake') return `/${slug.data}/intake/${id}`;
    // Client Portal Review 3 R11: a message opens that conversation, not the list.
    if (kind === 'message_thread') return `/${slug.data}/messages?thread=${id}`;
    // Client Portal Review 3 R05: a service opens My Services on that service, an announcement
    // that announcement, a note's reminder the Notes card (each login has one note).
    if (kind === 'engagement') return `/${slug.data}/services?service=${id}`;
    if (kind === 'announcement') return `/${slug.data}/announcements?announcement=${id}`;
    if (kind === 'client_note_reminder') return `/${slug.data}/messages#notes`;
    // Client Portal Review 3 R02: an invoice opens that invoice, an appointment that appointment
    // (the page checks it is this client's upcoming one), a shared file the firm's files.
    if (kind === 'invoice') return `/${slug.data}/invoices/${id}`;
    if (kind === 'appointment') return `/${slug.data}/appointments?action=view&id=${id}`;
    if (kind === 'document') return `/${slug.data}/documents?source=firm&doc=${id}`;
    // A document request opens that request's upload (a packet's id opens its packet's page).
    if (kind === 'document_request') return `/${slug.data}/documents?request=${id}`;
    // Client Portal Review 3 R09: a return opens Tax Returns on that return (it has no page).
    if (kind === 'tax_return') return `/${slug.data}/taxes?return=${id}`;
    const page = PORTAL[kind];
    return page ? `/${slug.data}${page}` : null;
  }
  // An appointment opens that appointment (Octavia's N3); its page checks access again.
  if (kind === 'appointment') return `/calendar/${id}`;
  // BK-CP3: the client's answer to its terms opens the bookkeeping client's Terms page.
  if (kind === 'bookkeeping_client') return `/bookkeeping/clients/${id}/terms`;
  // An automation's run opens in its log; the page loads it through the firm's own API (404 for
  // a run of another firm, or of a client a Staff member isn't assigned to).
  if (kind === 'automation_run') return `/automations/logs?run=${id}`;
  // A project deadline opens Tax Planning > Project Deadlines, which shows the member's own and
  // the ones shared with them (Tax Planning Review 2).
  if (kind === 'project_deadline') return '/tax-planning/deadlines';
  // T-D12: a task's reminder opens the task (its page checks access again).
  if (kind === 'task') return `/tasks/${id}`;
  // P4-8: a client's request or approval opens the plan's Review & Save step.
  if (kind === 'tax_plan') return `/tax-planning/plans/${id}/edit/review`;
  // B10: a client's approval opens the business plan's Review & Save step.
  if (kind === 'blocked_time') return '/settings/availability';
  if (kind === 'advisory_plan') return `/business-advisory/plans/${id}/edit/review`;
  // T-D15: a series that failed to make a task opens its overview.
  if (kind === 'task_series') return `/tasks/recurring/${id}`;
  // Reports Review 3 row 02: a scheduled report opens that run's page.
  if (kind === 'report_run') return `/reports/runs/${id}`;
  // FS-R31: a completed signature request opens that request's detail page.
  if (kind === 'esign_request') return `/firm-sign/requests/${id}`;
  // Compliance Review 3: a deadline's reminder opens the deadline (its page checks access again).
  if (kind === 'compliance_deadline') return `/compliance/${id}`;
  const page = FIRM[kind];
  if (typeof page !== 'function') return page;
  return clientId ? page(clientId) : null;
}
