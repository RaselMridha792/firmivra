import type { EsignEventType, NotificationCategory } from '@firmivra/types';

/**
 * NotifyService (R6): the one way the API sends email and SMS. Every stream calls
 * `notify.send({ template, to, businessId, data })`; R6 renders the template with the firm's
 * branding and hands it to SES (Mailpit locally) or SNS (the API log until the number is
 * registered). The recipient's notification preferences apply (step 5).
 *
 * What may go into `data` (CLAUDE.md hard rule 4, SYSTEM-DESIGN "Messaging"): names, the firm's
 * name, dates, titles and links. Never a password, a full SSN or EIN, a bank number, an amount,
 * document content or another client's details. A one-time code or token goes only into the
 * template field made for it (`code`, `link`).
 */

/**
 * The firm's name in a firm template is always the name of the firm `businessId` names, read by
 * NotifyService under that firm's own scope; `firmName` is ignored. It stays optional only so
 * calls written against step 1 still compile; leave it out (R6 removes it after step 6).
 */
type IgnoredFirmName = {
  /** @deprecated Ignored: the name comes from `businessId`. */ firmName?: string;
};

/**
 * Intake Forms Review 3, R2-19b/21: a client's emailed form also carries its no-login secure link
 * (`{PORTAL_BASE_URL}/{slug}/form#token=...`, issued for this email) and when it stops working;
 * both or neither. The email then shows "Fill Out This Form" to it and a separate "Complete in My
 * Client Portal" to `link`.
 */
type ClientSecureLink = { secureLink?: string; secureLinkExpiresAt?: Date };

/**
 * The data each template needs. Add a template here (and to TEMPLATE_CHANNEL and
 * TEMPLATE_SENDER) before using it.
 */
export interface NotifyTemplates {
  // ----- Staff (R2) -----
  /** Invite to a firm: activation link (`{APP_BASE_URL}/activate#token=...`), 7 days. */
  'staff.invite': IgnoredFirmName & { name: string; link: string; expiresAt: Date };
  /** The 6-digit code that verifies a member's mobile number (R60's column request 13). */
  'staff.phone-code': IgnoredFirmName & { code: string };
  /** SM33: an Owner of the firm reset the member's two-factor sign-in. */
  'staff.mfa-reset': IgnoredFirmName & { name: string };
  /**
   * SM33: the member set up two-factor sign-in. Firmivra's own notice: one login may be in
   * several firms.
   */
  'platform.mfa-enrolled': { name: string };
  /**
   * SA-FRM-F06: Firmivra asks the firm's owner for information (a Support ticket). The subject
   * and message are the Super Admin's own words; the link opens the request in the firm's
   * Settings > Requests from Firmivra, where the owner answers after signing in.
   */
  'platform.firm-info-request': {
    name: string;
    firmName: string;
    /** "#1004", as the ticket is numbered. */
    reference: string;
    subject: string;
    message: string;
    /** YYYY-MM-DD, or null for no date. */
    replyBy: string | null;
    link: string;
  };
  /** Q32 (SA-FRM-F07/F08): one-time email code for a closed-firm download link. */
  'platform.firm-download-code': { code: string };
  /** Q32: a download-only closed-firm link sent to its verified owner. */
  'platform.firm-download-link': { name: string; link: string; startsAt: Date; expiresAt: Date };

  // ----- Client portal (R3) -----
  /** The 6-digit code that verifies a sign-up's email. */
  'client.signup-email-code': IgnoredFirmName & { code: string };
  /** The 6-digit code that verifies a sign-up's phone. */
  'client.signup-sms-code': IgnoredFirmName & { code: string };
  /** Sent instead of a code when the email already has an account at this firm. */
  'client.already-registered': IgnoredFirmName & { signInLink: string };
  /** The firm approved the client's sign-up. */
  'client.signup-approved': IgnoredFirmName & { name: string; signInLink: string };
  /** The firm declined it. No reason goes to the client (Rasel, q18). */
  'client.signup-declined': IgnoredFirmName & { name: string };
  /** Client Portal Review 3 R15: the 6-digit code that verifies a new sign-in email. */
  'client.email-change-code': IgnoredFirmName & { code: string };
  /** R15: to the old address: the sign-in email changed (the new one masked, n***@example.com). */
  'client.email-changed': IgnoredFirmName & { maskedEmail: string };
  /**
   * R15: to an address another login already uses, in place of a code, so the answer to the
   * client who asked never says whether an email has a login (the lead's Dec 13 review).
   */
  'client.email-in-use': IgnoredFirmName & { signInLink: string };

  // ----- Begin Online, leads and messages (R11) -----
  /**
   * The visitor's link back to their Begin Online draft (`{PORTAL_BASE_URL}/{slug}/begin/resume
   * #token=...`). Nothing the visitor typed goes in: the address is not verified.
   */
  'begin-online.resume-link': IgnoredFirmName & { link: string; expiresAt: Date };
  /** To the visitor after they send a request. Fixed text and the firm's own service name only. */
  'lead.confirmation': IgnoredFirmName & { serviceName: string };
  /** To the firm's owner and admins: a new Begin Online request. No answers and no names. */
  'lead.received': IgnoredFirmName & {
    serviceName: string;
    link: string;
    /** SH-05.1: the client's name, their only detail in the office email. */
    clientName?: string | null;
  };
  /**
   * To the extra addresses a firm lists under Intake Form Settings > Notify additional emails
   * (Octavia's I7): a client submitted an intake form. The form's title and the client's name
   * (Intake guide A SH-05.1), never an answer, file or amount. `link`: the workspace's Intake Forms. An INTAKE notice,
   * not an always-sent one: it is sent with no `recipient` (the address has no account), so no
   * preference applies to it.
   */
  'intake.submitted-notice': IgnoredFirmName & {
    formTitle: string;
    link: string;
    /** The client's or lead's name; null when it has none. */
    clientName?: string | null;
  };
  /**
   * Intake Forms Review Two row 21/23: Intake Form Settings > Send confirmation email to client.
   * The person who submitted a form (a client in the portal, or a lead through the emailed link)
   * gets a plain "we received your form": the form's title and the firm's name, never an answer.
   * The firm turned it on, so it is always sent (ACCOUNT), as a lead's own confirmation.
   */
  'intake.received': IgnoredFirmName & { formTitle: string };
  /**
   * A form the firm sent a lead (Intake Forms Review Two, ACCESS-01): the secure link
   * (`{PORTAL_BASE_URL}/{slug}/form#token=...`) and when it stops working. `subject` and `message`
   * are what the member typed on Send Intake Form; they go out, and nowhere else. A lead has no
   * account, so no preferences; the member chose to send it.
   */
  'intake.lead-link': IgnoredFirmName & {
    formTitle: string;
    link: string;
    expiresAt: Date;
    subject: string | null;
    message: string | null;
  };
  /**
   * Intake Forms Review Two 19b: a client sent a form by Email gets this email (the portal notice
   * is written too). The member's own subject and message, the form's title and its link to the
   * exact form in the portal (ACCESS-01). Never any answer. Read when the email is sent.
   */
  'intake.sent': IgnoredFirmName & {
    name: string;
    formTitle: string;
    link: string;
    subject: string | null;
    message: string | null;
    /** YYYY-MM-DD in the firm's calendar, or null. */
    dueOn: string | null;
    expiresAt: Date | null;
  } & ClientSecureLink;
  /** The form's first or final reminder by email (an Email form), with the same words as its send. */
  'intake.reminder': IgnoredFirmName & {
    name: string;
    formTitle: string;
    link: string;
    subject: string | null;
    message: string | null;
    dueOn: string | null;
    expiresAt: Date | null;
  } & ClientSecureLink;
  /** The firm converted the lead: an invitation to sign up on the client portal. */
  'client.portal-invite': IgnoredFirmName & { name: string; signUpLink: string };
  /** The firm invites an existing client to its portal: a sealed link that expires. */
  'client.portal-invitation': IgnoredFirmName & { name: string; link: string; expiresAt: Date };
  /** A new message in a thread. Never the message text: the reader opens the link. */
  /** Review 2 (Messaging): `body` only when the message was sent with its text; `documents`
   * only as a count (the files stay behind the portal sign-in). */
  'message.received': IgnoredFirmName & {
    name: string;
    link: string;
    /** Both or neither: the message was sent with its text. */
    includesBody?: true;
    body?: string;
    documents?: number;
    /**
     * Review 3 F05: how many of them are attached as password-protected PDFs, and how many could
     * not be (they stay portal links). Only when the message was sent with that choice.
     */
    attachedPdfs?: number;
    notAttached?: number;
  };
  /**
   * Send Email from the Leads page: the member's own subject and text to a lead (no account, so
   * no preferences). `body` is the text the member typed: it goes out, and nowhere else. `html`
   * is the same message formatted (email-html.ts), cleaned by the sender and again here.
   */
  'lead.message-email': IgnoredFirmName & {
    name: string;
    subject: string | null;
    body: string;
    html?: string | null;
  };
  /** Send SMS from the Leads page: the member's own text. */
  'lead.message-sms': IgnoredFirmName & { body: string };

  // ----- Super Admin Communications (R56; Firmivra's own messages, businessId null) -----
  /**
   * A Super Admin team member's message to a firm's person, a sales lead or a team member: their
   * own subject and text (merge fields already filled). It goes out, and nowhere else.
   */
  'platform.message-email': { name: string; subject: string; body: string };
  /** The same as a text message. */
  'platform.message-sms': { body: string };

  // ----- Firm applications (R4; Firmivra's own messages, businessId null) -----
  /**
   * No data: the address is not verified yet, so nothing the applicant typed goes into this email
   * (it would let anyone send Firmivra-signed text to any inbox).
   */
  'firm-application.received': Record<string, never>;
  /** Request Information: the applicant replies to Firmivra support (`replyTo`). */
  /** SA-APP-F03: what is needed, and the protected link to answer (14 days). */
  'firm-application.info-requested': {
    name: string;
    legalName: string;
    message: string;
    link: string;
    expiresAt: Date;
  };
  /** SA-APP-Y06: the 6-digit code the applicant types before answering (10 minutes). */
  'firm-application.response-code': { name: string; code: string };
  /** Approved: the owner's activation link (R2 invite), 7 days. */
  'firm-application.approved': { name: string; legalName: string; link: string; expiresAt: Date };
  /** Declined, with the reason the Super Admin wrote for the applicant. */
  'firm-application.declined': { name: string; legalName: string; reason: string };

  // ----- Documents (R5) -----
  /**
   * Client Portal Review 3 R08: the firm shared a file with the client. No file name or content:
   * the link opens that file in the portal, after sign-in.
   */
  'document.shared': IgnoredFirmName & { name: string; link: string };
  /** The firm asks for a document (no content; the client opens the portal to see it). */
  'document.requested': IgnoredFirmName & {
    name: string;
    title: string;
    /** YYYY-MM-DD in the firm's calendar, or null. */
    dueOn: string | null;
    link: string;
  };
  /**
   * The same request as a text, to a client who agreed to texts about documents (their own
   * preference) when the firm sends texts. No content beyond the title: the portal holds the rest.
   */
  'document.requested-sms': IgnoredFirmName & {
    title: string;
    /** YYYY-MM-DD in the firm's calendar, or null. */
    dueOn: string | null;
    link: string;
  };

  // ----- Workspaces (BK-CP2) -----
  /**
   * The firm published a Bookkeeping report: the service's name (the firm's own words) and the
   * portal link to My Services. Never the report's title, figures or file.
   */
  'report.published': IgnoredFirmName & { name: string; title: string; link: string };
  /**
   * Payroll Review 3 Flow-N8: the firm published a payroll report to the client's portal. The
   * client's name and the portal link only: never an amount, a worker's name, the report's
   * period or file, and never an attachment.
   */
  'payroll-report.published': IgnoredFirmName & { name: string; link: string };

  // ----- Announcements (CP-3d) -----
  /**
   * A general announcement went live in the client's portal: its title (the firm's own words,
   * filled for the client) and the portal link. Never its text: the portal holds the rest.
   */
  'announcement.published': IgnoredFirmName & { name: string; title: string; link: string };
  /** The same as a text, to a client who agreed to texts about announcements. */
  'announcement.published-sms': IgnoredFirmName & { title: string; link: string };

  // ----- Appointments (R12) -----
  'appointment.booked': AppointmentData;
  'appointment.changed': AppointmentData;
  'appointment.reminder': AppointmentData;
  'appointment.completed': AppointmentData;
  'appointment.no-show': AppointmentData;
  /**
   * A7: a configured Text reminder, to a client who agreed to appointment texts, when the firm
   * sends texts. The time and the portal link, the reminder's own note, and the client
   * instructions only when the appointment shows them in texts (B9).
   */
  'appointment.reminder-sms': IgnoredFirmName &
    Pick<AppointmentData, 'title' | 'startsAt' | 'timeZone' | 'link' | 'message' | 'instructions'>;
  /**
   * P4-1: a lead's own appointment (no client yet), to the lead's email: the booking's
   * confirmation and its reminder only. No portal (a lead has none): no link and no ask to confirm.
   */
  'appointment.lead-booked': LeadAppointmentData;
  'appointment.lead-reminder': LeadAppointmentData;
  /** Appointments Review 2 (P3): the firm cancelled it; the reason staff gave, if any. */
  'appointment.cancelled': Omit<AppointmentData, 'message' | 'instructions'> & {
    reason: string | null;
  };
  /**
   * Appointments A3 (R55): an earlier time opened for the client's appointment on the waitlist.
   * The times only: never notes, instructions, staff or place.
   */
  'appointment.waitlist-offer': IgnoredFirmName & {
    name: string;
    offeredStartsAt: Date;
    /** The appointment's own time, which stands unless the client takes the earlier one. */
    startsAt: Date;
    /** The offer is held for the client until then. */
    expiresAt: Date;
    timeZone: string;
    link: string;
  };

  // ----- Reports (Reports Review 3 row 02) -----
  /** To a member: a scheduled report is ready. A link only, never the file or a figure. */
  'report.scheduled': IgnoredFirmName & {
    name: string;
    /** The report's name: the firm's own words. */
    title: string;
    /** The dates it covers (YYYY-MM-DD). */
    from: string;
    to: string;
    /** The run's page on the firm's app site. */
    link: string;
  };

  // ----- Tasks (R60, Tasks T-D12) -----
  /** To a member: a task assigned to them is coming due. */
  'task.reminder': IgnoredFirmName & {
    name: string;
    /** The task's title: the firm's own words. */
    title: string;
    /** The due date (YYYY-MM-DD). */
    dueOn: string;
    /** The due date and time, when the task has a time. */
    dueAt?: Date;
    /** The firm's time zone (IANA). */
    timeZone: string;
    /** The task on the firm's app site. */
    link: string;
  };

  // ----- Tax Planning (R56, Tax Planning Review 2: Project Deadlines) -----
  /** To a member: a project deadline (their own or shared with them) is coming up. */
  'project-deadline.reminder': IgnoredFirmName & {
    name: string;
    /** The deadline's name: the firm's own words. */
    title: string;
    dueAt: Date;
    /** The firm's time zone (IANA). */
    timeZone: string;
    /** Tax Planning > Project Deadlines on the firm's app site. */
    link: string;
  };

  // ----- Compliance (Review 3, Send Reminder Now) -----
  /** To the deadline's assigned member: a reminder sent by hand or on its day. */
  'compliance-deadline.reminder': IgnoredFirmName & {
    name: string;
    /** The deadline's name: the firm's own words. */
    title: string;
    /** The official due date (YYYY-MM-DD). */
    dueOn: string;
    /** The deadline on the firm's app site. */
    link: string;
  };
  /** To the client's main login, for a deadline the firm shows them. */
  'compliance-deadline.client-reminder': IgnoredFirmName & {
    name: string;
    title: string;
    /** The official due date (YYYY-MM-DD). */
    dueOn: string;
    /** The client portal. */
    link: string;
  };
  /** To the assigned member, or the Owners and Admins: the deadline is past due and still open. */
  'compliance-deadline.past-due': IgnoredFirmName & {
    name: string;
    title: string;
    /** The official due date (YYYY-MM-DD). */
    dueOn: string;
    /** The deadline on the firm's app site. */
    link: string;
  };

  // ----- Invoices (R7; no amounts in messages) -----
  /** R10: `secureLink` is the email's own View or Pay link (one invoice, no sign-in). */
  'invoice.sent': IgnoredFirmName & {
    name: string;
    invoiceNumber: string;
    link: string;
  } & ClientSecureLink;
  /** I-C02, I-N04: an open invoice is coming due; the portal link to see and pay it. */
  'invoice.reminder': IgnoredFirmName & {
    name: string;
    invoiceNumber: string;
    /** YYYY-MM-DD. */
    dueOn: string;
    link: string;
  } & ClientSecureLink;
  /** I-C02, I-N04: an unpaid invoice is overdue; the portal link to see and pay it. */
  'invoice.overdue': IgnoredFirmName & {
    name: string;
    invoiceNumber: string;
    /** YYYY-MM-DD. */
    dueOn: string;
    link: string;
  } & ClientSecureLink;
  'payment.received': IgnoredFirmName & { name: string; invoiceNumber: string; link: string };
  /** Q23 (IP-041): a bank payment did not go through; the portal link to pay again. */
  'payment.failed': IgnoredFirmName & { name: string; invoiceNumber: string; link: string };
  /**
   * Services & Pricing Review 3: to a member (Owner, Admin, the client's assigned member), a
   * client placed a package order. The package's name and the invoice's number; never the
   * client's name or an amount. `link` is the client's invoices on the firm's app site.
   */
  'package-order.placed': IgnoredFirmName & {
    name: string;
    packageName: string;
    invoiceNumber: string;
    link: string;
  };
  /**
   * To the client: their $0 package order is complete. `status` is what their screen says
   * ("Confirmed — no payment due"); never "Canceled", never an invoice. `link` is the portal.
   */
  'package-order.confirmed': IgnoredFirmName & {
    name: string;
    packageName: string;
    status: string;
    link: string;
  };

  // ----- Firm Sign (R13): titles, names, dates, links and the sender's own note on a request;
  // never a field value, document content or a decline or void reason -----
  /**
   * Asks a recipient to sign. `link` is `{PORTAL_BASE_URL}/{slug}/sign#t=<token>`: it carries the
   * token, so never log it. `message` is the sender's own note (capped at 1000 characters).
   */
  'esign.request': EsignRecipientData & {
    senderName: string;
    message: string | null;
    /** FS-N12: they signed the original; the document was corrected and they sign again. */
    signAgain?: boolean;
  };
  /** The 6-digit code that opens a signing link, valid 15 minutes. */
  'esign.code': { code: string; title: string };
  'esign.reminder': EsignRecipientData;
  /** The request expires at `expiresAt` (shown in the firm's time zone). */
  'esign.expiring': EsignRecipientData & { expiresAt: Date };
  /**
   * Everyone signed. An external signer gets `copyLink` (read-only copy, 30 days); a portal
   * client gets `portalLink` instead.
   */
  'esign.completed': EsignNamed &
    ({ copyLink: string; portalLink?: never } | { portalLink: string; copyLink?: never });
  /** To the sender. Never the decline reason: it can hold client content. `link`: the workspace. */
  'esign.declined': EsignNamed & { signerName: string; link: string };
  /** To the recipients: the firm cancelled it. No reason. */
  'esign.voided': EsignNamed;
  /** To an internal approver. `link`: the request in the workspace. */
  'esign.approval-requested': EsignNamed & { senderName: string; link: string };
  /**
   * To the sender: what happened. `signerName` for VIEWED and SIGNED (and the approver for
   * APPROVAL_REJECTED); `waitingOn` (SIGNED only)
   * names the signers whose turn it is now ("Waiting on Another Signer", spec section 23).
   */
  'esign.staff-update': EsignNamed & {
    event: EsignStaffEvent;
    signerName?: string | null;
    waitingOn?: string[] | null;
    link: string;
  };
  /** R3-R03: a template test send, carrying the already rendered subject and body. */
  'template.test-email': { subject: string; body: string };
  'template.test-sms': { body: string };
}

/** The person the email is for (their name, or empty for "Hello,") and the request's title. */
export interface EsignNamed {
  name: string;
  /** The request's title (capped at 200 characters). */
  title: string;
}

export interface EsignRecipientData extends EsignNamed {
  /** The signing link (carries the token: never log it). */
  link: string;
  /**
   * FS-014: the email's open pixel (a Firmivra link, signed for this email only), given only while
   * the firm's Read receipts setting is On. Drawn as a hidden 1x1 image; never in the text part.
   */
  openPixel?: string;
}

/** The timeline events a sender is told about (declined has its own template). */
export const ESIGN_STAFF_EVENTS = [
  /** FS-N10: the request was sent (one notice to the initiating staff member). */
  'SENT',
  'VIEWED',
  'SIGNED',
  'COMPLETED',
  'EXPIRED',
  /** An approver asked for changes (never their note: it is staff only). */
  'APPROVAL_REJECTED',
  /** Every approver approved, but sending it failed: the sender opens it and sends it. */
  'APPROVED',
] as const satisfies readonly EsignEventType[];
export type EsignStaffEvent = (typeof ESIGN_STAFF_EVENTS)[number];

export interface AppointmentData extends IgnoredFirmName {
  name: string;
  /** What the appointment is, e.g. "Tax review". */
  title: string;
  startsAt: Date;
  /** The appointment's saved client time zone (IANA), falling back to the firm's zone. */
  timeZone: string;
  link: string;
  /**
   * Review 2 (B7): the firm's own words (a confirmation message, or the due reminder's note);
   * none keeps the standard wording.
   */
  message?: string | null;
  /** Review 2 (B9): the client instructions, when the appointment shows them in email. */
  instructions?: string | null;
  /** Review 2 (row 8): the firm booked it and asks the client to confirm it in the portal. */
  confirmAsk?: boolean;
  /** A reschedule uses explicit rescheduled wording while other appointment edits stay generic. */
  noticeKind?: 'RESCHEDULE' | 'CONFIRMED';
  status?: string;
  id?: string;
  appointmentId?: string;
  confirmLink?: string;
  rescheduleLink?: string;
  cancelLink?: string;
}

/** P4-1: a lead's appointment notice: as a client's, without the portal link or confirm ask. */
export type LeadAppointmentData = Omit<AppointmentData, 'link' | 'confirmAsk'>;

export type NotifyTemplate = keyof NotifyTemplates;
export type NotifyChannel = 'email' | 'sms';

/** The channel each template goes out on. */
export const TEMPLATE_CHANNEL: Readonly<Record<NotifyTemplate, NotifyChannel>> = {
  'template.test-email': 'email',
  'template.test-sms': 'sms',
  'staff.invite': 'email',
  'staff.phone-code': 'sms',
  'staff.mfa-reset': 'email',
  'platform.mfa-enrolled': 'email',
  'platform.firm-info-request': 'email',
  'platform.firm-download-code': 'email',
  'platform.firm-download-link': 'email',
  'client.signup-email-code': 'email',
  'client.signup-sms-code': 'sms',
  'client.already-registered': 'email',
  'client.signup-approved': 'email',
  'client.signup-declined': 'email',
  'client.email-change-code': 'email',
  'client.email-changed': 'email',
  'client.email-in-use': 'email',
  'firm-application.received': 'email',
  'firm-application.info-requested': 'email',
  'firm-application.response-code': 'email',
  'firm-application.approved': 'email',
  'firm-application.declined': 'email',
  'document.shared': 'email',
  'document.requested': 'email',
  'document.requested-sms': 'sms',
  'report.published': 'email',
  'payroll-report.published': 'email',
  'announcement.published': 'email',
  'announcement.published-sms': 'sms',
  'appointment.booked': 'email',
  'appointment.changed': 'email',
  'appointment.reminder': 'email',
  'appointment.reminder-sms': 'sms',
  'appointment.lead-booked': 'email',
  'appointment.lead-reminder': 'email',
  'appointment.completed': 'email',
  'appointment.no-show': 'email',
  'appointment.cancelled': 'email',
  'appointment.waitlist-offer': 'email',
  'project-deadline.reminder': 'email',
  'report.scheduled': 'email',
  'task.reminder': 'email',
  'compliance-deadline.reminder': 'email',
  'compliance-deadline.client-reminder': 'email',
  'compliance-deadline.past-due': 'email',
  'invoice.sent': 'email',
  'invoice.reminder': 'email',
  'invoice.overdue': 'email',
  'payment.received': 'email',
  'payment.failed': 'email',
  'package-order.placed': 'email',
  'package-order.confirmed': 'email',
  'esign.request': 'email',
  'esign.code': 'email',
  'esign.reminder': 'email',
  'esign.expiring': 'email',
  'esign.completed': 'email',
  'esign.declined': 'email',
  'esign.voided': 'email',
  'esign.approval-requested': 'email',
  'esign.staff-update': 'email',
  'begin-online.resume-link': 'email',
  'lead.confirmation': 'email',
  'lead.received': 'email',
  'intake.submitted-notice': 'email',
  'intake.received': 'email',
  'intake.lead-link': 'email',
  'intake.sent': 'email',
  'intake.reminder': 'email',
  'client.portal-invite': 'email',
  'client.portal-invitation': 'email',
  'message.received': 'email',
  'lead.message-email': 'email',
  'lead.message-sms': 'sms',
  'platform.message-email': 'email',
  'platform.message-sms': 'sms',
};

/**
 * Who a template comes from: `platform` is Firmivra's own (businessId null, Firmivra's branding),
 * `firm` is a firm's (its businessId, name and colours). NotifyService refuses a message whose
 * businessId does not fit, so a caller can never send one brand's email in the other's look.
 */
export type NotifySender = 'firm' | 'platform';

export const TEMPLATE_SENDER: Readonly<Record<NotifyTemplate, NotifySender>> = {
  'template.test-email': 'firm',
  'template.test-sms': 'firm',
  'staff.invite': 'firm',
  'staff.phone-code': 'firm',
  'staff.mfa-reset': 'firm',
  'platform.mfa-enrolled': 'platform',
  'platform.firm-info-request': 'platform',
  'platform.firm-download-code': 'platform',
  'platform.firm-download-link': 'platform',
  'client.signup-email-code': 'firm',
  'client.signup-sms-code': 'firm',
  'client.already-registered': 'firm',
  'client.signup-approved': 'firm',
  'client.signup-declined': 'firm',
  'client.email-change-code': 'firm',
  'client.email-changed': 'firm',
  'client.email-in-use': 'firm',
  'firm-application.received': 'platform',
  'firm-application.info-requested': 'platform',
  'firm-application.response-code': 'platform',
  'firm-application.approved': 'platform',
  'firm-application.declined': 'platform',
  'document.shared': 'firm',
  'document.requested': 'firm',
  'document.requested-sms': 'firm',
  'report.published': 'firm',
  'payroll-report.published': 'firm',
  'announcement.published': 'firm',
  'announcement.published-sms': 'firm',
  'appointment.booked': 'firm',
  'appointment.changed': 'firm',
  'appointment.reminder': 'firm',
  'appointment.reminder-sms': 'firm',
  'appointment.lead-booked': 'firm',
  'appointment.lead-reminder': 'firm',
  'appointment.completed': 'firm',
  'appointment.no-show': 'firm',
  'appointment.cancelled': 'firm',
  'appointment.waitlist-offer': 'firm',
  'project-deadline.reminder': 'firm',
  'report.scheduled': 'firm',
  'task.reminder': 'firm',
  'compliance-deadline.reminder': 'firm',
  'compliance-deadline.client-reminder': 'firm',
  'compliance-deadline.past-due': 'firm',
  'invoice.sent': 'firm',
  'invoice.reminder': 'firm',
  'invoice.overdue': 'firm',
  'payment.received': 'firm',
  'payment.failed': 'firm',
  'package-order.placed': 'firm',
  'package-order.confirmed': 'firm',
  'esign.request': 'firm',
  'esign.code': 'firm',
  'esign.reminder': 'firm',
  'esign.expiring': 'firm',
  'esign.completed': 'firm',
  'esign.declined': 'firm',
  'esign.voided': 'firm',
  'esign.approval-requested': 'firm',
  'esign.staff-update': 'firm',
  'begin-online.resume-link': 'firm',
  'lead.confirmation': 'firm',
  'lead.received': 'firm',
  'intake.submitted-notice': 'firm',
  'intake.received': 'firm',
  'intake.lead-link': 'firm',
  'intake.sent': 'firm',
  'intake.reminder': 'firm',
  'client.portal-invite': 'firm',
  'client.portal-invitation': 'firm',
  'message.received': 'firm',
  'lead.message-email': 'firm',
  'lead.message-sms': 'firm',
  'platform.message-email': 'platform',
  'platform.message-sms': 'platform',
};

/**
 * A firm's messages to its own team: they don't carry the sender, header, footer and disclaimer of
 * Settings > Communications, which are for clients (and leads).
 */
export const TEAM_TEMPLATES: ReadonlySet<NotifyTemplate> = new Set<NotifyTemplate>([
  'template.test-email',
  'staff.invite',
  'staff.mfa-reset',
  'project-deadline.reminder',
  'report.scheduled',
  'task.reminder',
  'compliance-deadline.reminder',
  'compliance-deadline.past-due',
  'package-order.placed',
  'esign.declined',
  'esign.approval-requested',
  'esign.staff-update',
  'lead.received',
  'intake.submitted-notice',
]);

/**
 * Codes, invites and approvals reach the person whatever their notification preferences say
 * (they are part of signing in or of a decision about them).
 */
export const ALWAYS_SENT: ReadonlySet<NotifyTemplate> = new Set<NotifyTemplate>([
  'template.test-email',
  'template.test-sms',
  'staff.invite',
  'staff.phone-code',
  'staff.mfa-reset',
  'platform.mfa-enrolled',
  // SA-FRM-F06: Firmivra's request to the owner about their own firm's account.
  'platform.firm-info-request',
  'client.signup-email-code',
  'client.signup-sms-code',
  'client.already-registered',
  'client.signup-approved',
  'client.signup-declined',
  'client.email-change-code',
  'client.email-changed',
  'client.email-in-use',
  'firm-application.received',
  'firm-application.info-requested',
  'firm-application.response-code',
  'firm-application.approved',
  'firm-application.declined',
  // Firm Sign: the code, a request to sign and its expiry warning are part of a transaction the
  // recipient is in the middle of; reminders and the rest follow preferences.
  'esign.code',
  'esign.request',
  'esign.expiring',
  // A Begin Online visitor has no account, so no preferences; an invitation is a decision.
  'begin-online.resume-link',
  'lead.confirmation',
  'client.portal-invite',
  'client.portal-invitation',
  // A lead has no account, so no preferences to switch it off; the member chose to send it.
  'intake.lead-link',
  // The member chose to send this form by Email (19b): the client's preferences don't stop it.
  'intake.sent',
  'intake.reminder',
  'lead.message-email',
  'lead.message-sms',
  // The team member chose to write to this person (B6); there is no preference to switch it off.
  'platform.message-email',
  'platform.message-sms',
]);

/**
 * The preference category of each template (notification_preferences.category). ACCOUNT notices
 * ignore preferences, like ALWAYS_SENT: the database keeps no preference for them.
 */
export const TEMPLATE_CATEGORY: Readonly<Record<NotifyTemplate, NotificationCategory>> = {
  'template.test-email': 'ACCOUNT',
  'template.test-sms': 'ACCOUNT',
  'staff.invite': 'ACCOUNT',
  'staff.phone-code': 'ACCOUNT',
  'staff.mfa-reset': 'ACCOUNT',
  'platform.mfa-enrolled': 'ACCOUNT',
  'platform.firm-info-request': 'ACCOUNT',
  'platform.firm-download-code': 'ACCOUNT',
  'platform.firm-download-link': 'ACCOUNT',
  'client.signup-email-code': 'ACCOUNT',
  'client.signup-sms-code': 'ACCOUNT',
  'client.already-registered': 'ACCOUNT',
  'client.signup-approved': 'ACCOUNT',
  'client.signup-declined': 'ACCOUNT',
  'client.email-change-code': 'ACCOUNT',
  'client.email-changed': 'ACCOUNT',
  'client.email-in-use': 'ACCOUNT',
  'firm-application.received': 'ACCOUNT',
  'firm-application.info-requested': 'ACCOUNT',
  'firm-application.response-code': 'ACCOUNT',
  'firm-application.approved': 'ACCOUNT',
  'firm-application.declined': 'ACCOUNT',
  'document.shared': 'DOCUMENTS',
  'document.requested': 'DOCUMENTS',
  'document.requested-sms': 'DOCUMENTS',
  'report.published': 'SERVICES',
  'payroll-report.published': 'DOCUMENTS',
  'announcement.published': 'ANNOUNCEMENTS',
  'announcement.published-sms': 'ANNOUNCEMENTS',
  'appointment.booked': 'APPOINTMENTS',
  'appointment.changed': 'APPOINTMENTS',
  'appointment.reminder': 'APPOINTMENTS',
  'appointment.reminder-sms': 'APPOINTMENTS',
  'appointment.lead-booked': 'APPOINTMENTS',
  'appointment.lead-reminder': 'APPOINTMENTS',
  'appointment.completed': 'APPOINTMENTS',
  'appointment.no-show': 'APPOINTMENTS',
  'appointment.cancelled': 'APPOINTMENTS',
  'appointment.waitlist-offer': 'APPOINTMENTS',
  'project-deadline.reminder': 'SERVICES',
  'report.scheduled': 'SERVICES',
  'task.reminder': 'SERVICES',
  'compliance-deadline.reminder': 'SERVICES',
  'compliance-deadline.client-reminder': 'SERVICES',
  'compliance-deadline.past-due': 'SERVICES',
  'invoice.sent': 'BILLING',
  'invoice.reminder': 'BILLING',
  'invoice.overdue': 'BILLING',
  'payment.received': 'BILLING',
  'payment.failed': 'BILLING',
  'package-order.placed': 'BILLING',
  'package-order.confirmed': 'BILLING',
  // No e-sign category yet: Firm Sign notices are document notices, except the always-sent ones.
  'esign.request': 'ACCOUNT',
  'esign.code': 'ACCOUNT',
  'esign.reminder': 'DOCUMENTS',
  'esign.expiring': 'ACCOUNT',
  'esign.completed': 'DOCUMENTS',
  'esign.declined': 'DOCUMENTS',
  'esign.voided': 'DOCUMENTS',
  'esign.approval-requested': 'DOCUMENTS',
  'esign.staff-update': 'DOCUMENTS',
  'begin-online.resume-link': 'ACCOUNT',
  'lead.confirmation': 'ACCOUNT',
  'lead.received': 'INTAKE',
  'intake.submitted-notice': 'INTAKE',
  'intake.received': 'ACCOUNT',
  'intake.lead-link': 'ACCOUNT',
  // Always sent (the member chose Email), so in ACCOUNT, as the lead's link.
  'intake.sent': 'ACCOUNT',
  'intake.reminder': 'ACCOUNT',
  'client.portal-invite': 'ACCOUNT',
  'client.portal-invitation': 'ACCOUNT',
  'message.received': 'MESSAGES',
  'lead.message-email': 'ACCOUNT',
  'lead.message-sms': 'ACCOUNT',
  'platform.message-email': 'ACCOUNT',
  'platform.message-sms': 'ACCOUNT',
};

export interface NotifyMessage<T extends NotifyTemplate = NotifyTemplate> {
  template: T;
  /** An email address, or an E.164 phone number for an SMS template. */
  to: string;
  /**
   * The firm the message comes from: its name and branding in client emails, and its sender
   * name. Null for Firmivra's own messages (firm applications). TEMPLATE_SENDER says which; a
   * mismatch rejects with NotifyTemplateError.
   */
  businessId: string | null;
  /**
   * Who it is for, when they have an account: the message is skipped (resolves, nothing sent)
   * when they switched its category (TEMPLATE_CATEGORY) off on its channel. ALWAYS_SENT templates
   * and ACCOUNT notices ignore preferences. Without it, nothing is skipped.
   */
  recipient?: { userId: string } | { clientAccountId: string };
  /** For example Firmivra support, for an information request. */
  replyTo?: string;
  data: NotifyTemplates[T];
  /**
   * Email only (SA-COM-R1/R3): files sent as attachments, never inline. The caller checked them
   * (scanned CLEAN, within the size limit); an SMS template refuses any.
   */
  attachments?: readonly NotifyAttachment[];
  /**
   * Clients Review 3 R01: the outbox row (notification_deliveries) this email is for. An email of
   * a firm (businessId set) then carries the firm's and the row's ids as provider tags, so the
   * provider's delivered and bounced events find their row (email-events/). Ids only.
   */
  deliveryId?: string;
}

/** One email attachment: its bytes, with the name and type the recipient sees. */
export interface NotifyAttachment {
  fileName: string;
  contentType: string;
  content: Uint8Array;
}

/** What a send that reached a provider can tell: the provider's own message id (email only). */
export interface SendResult {
  providerMessageId: string | null;
  /**
   * Clients Review 3 R01: nothing went out, and why: the recipient turned this category off on
   * this channel (PREFERENCE_OFF), or the message was only written to the log (LOG_ONLY:
   * EMAIL_MODE=log, or no registered SMS number). Absent when the provider took the message.
   */
  skipped?: SendSkip;
}

/** Why a send sent nothing (R01): a code only, never an address. */
export type SendSkip = 'PREFERENCE_OFF' | 'LOG_ONLY';

export interface NotifyService {
  /** False when the firm has no SMS provider (a log-only stand-in). */
  readonly smsConfigured?: boolean;
  /**
   * Sends one message. Resolves once the provider (or, in a log mode, the API log) has it.
   * Rejects with NotifyDeliveryError when the provider refuses it or cannot be reached, and with
   * NotifyTemplateError or UnknownFirmError for a programming error (a template or data that does
   * not fit, a firm that does not exist). No error holds the address, the text or the data.
   * The caller decides what a failure means: usually its own flow stands, and it logs a warning
   * with its record's id (as R4 does), never the address.
   */
  send<T extends NotifyTemplate>(message: NotifyMessage<T>): Promise<SendResult | void>;
}

/** Nest injection token: `@Inject(NOTIFY_SERVICE) private readonly notify: NotifyService`. */
export const NOTIFY_SERVICE = Symbol('NOTIFY_SERVICE');
