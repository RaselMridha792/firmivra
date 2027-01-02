import { type Branding, FIRMIVRA_BRANDING, hexColor } from './branding.js';
import { cleanEmailHtml, emailHtmlHasContent, firmImages } from './email-html.js';
import {
  ALWAYS_SENT,
  ESIGN_STAFF_EVENTS,
  type EsignNamed,
  type EsignStaffEvent,
  type NotifyTemplate,
  type NotifyTemplates,
  TEMPLATE_SENDER,
} from './notify.types.js';

/**
 * Subject, plain text and simple HTML for every template (R6 step 3). A message holds the
 * template's data and the sender's branding, nothing else: no address, no other record, no
 * amount. Every value is escaped in the HTML. A firm template names the firm the branding was
 * loaded for (`branding.name`), never a name from the data.
 */

/** The template or its data is wrong: a programming error, so NotifyService.send rejects. */
export class NotifyTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotifyTemplateError';
  }
}

export interface RenderedEmail {
  channel: 'email';
  /** The sender's name as the email shows it (cleaned like every other value). */
  fromName: string;
  subject: string;
  text: string;
  html: string;
}

export interface RenderedSms {
  channel: 'sms';
  text: string;
}

export interface RenderOptions {
  /** The email has a Reply-To (for example Firmivra support), so the text may ask for a reply. */
  canReply?: boolean;
  /**
   * The recipient can switch this message off (NotifyService: a firm's message to someone with an
   * account, not ALWAYS_SENT), so the footer may say where. Never for a bare address.
   */
  canOptOut?: boolean;
  /**
   * The origins a link may go to: the app, portal and admin sites from config (NotifyConfig's
   * `linkOrigins`). Without them every link is refused.
   */
  linkOrigins?: readonly string[];
}

/** One part of an email. Each becomes plain text and HTML. */
type Block =
  | { kind: 'text'; text: string }
  | { kind: 'small'; text: string }
  | { kind: 'code'; code: string }
  | { kind: 'quote'; label: string; text: string }
  | { kind: 'facts'; rows: [label: string, value: string][] }
  /** `secondary`: drawn as an outline, under the main button (R2-19b/21's portal button). */
  | { kind: 'button'; label: string; url: string; secondary?: true }
  /** Formatted text a member wrote (email-html.ts, cleaned again here), with its plain form. */
  | { kind: 'html'; html: string; text: string }
  /** FS-014: a hidden 1x1 image whose load records the email as opened (HTML only). */
  | { kind: 'pixel'; url: string };

type Content = { channel: 'email'; subject: string; blocks: Block[] } | RenderedSms;

// ---------- Values ----------

const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/gu;

/**
 * The sender's name for the header, the footer and the From line: one line, without format
 * characters (bidi overrides and isolates, zero-width marks), so a firm's name can't reverse or
 * hide part of what the inbox shows.
 */
export function senderName(value: string): string {
  return oneLine(value.replace(/\p{Cf}/gu, ''));
}

/** One line: line breaks, tabs and control characters become one space. */
function oneLine(value: string): string {
  return value
    .replace(BIDI_CONTROLS, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
}

/** Text that keeps its line breaks (a reason, a message); other control characters go. */
function multiLine(value: string): string {
  return value
    .replace(BIDI_CONTROLS, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Cc}/gu, (c) => (c === '\n' ? c : ' '))
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function field<D extends object>(data: D, key: keyof D & string): unknown {
  return (data as Record<string, unknown>)[key];
}

/** A text field the template needs, on one line. Missing or empty is a programming error. */
function required<D extends object>(data: D, key: keyof D & string): string {
  const value = field(data, key);
  const text = typeof value === 'string' ? oneLine(value) : '';
  if (!text) throw new NotifyTemplateError(`Template data needs ${key}`);
  return text;
}

/** Like `required`, keeping line breaks. */
function requiredText<D extends object>(data: D, key: keyof D & string): string {
  const value = field(data, key);
  const text = typeof value === 'string' ? multiLine(value) : '';
  if (!text) throw new NotifyTemplateError(`Template data needs ${key}`);
  return text;
}

/** A one-time code: one short word. */
function code(data: { code: string }): string {
  const value = required(data, 'code');
  if (value.length > 12 || value.includes(' ')) throw new NotifyTemplateError('Invalid code');
  return value;
}

/**
 * A link to one of Firmivra's own sites: its origin (scheme, host and port) must be exactly one of
 * `options.linkOrigins`, with no user name or password and no space, control or format character
 * anywhere. Returns the parsed, normalised form (the fragment of an activation link stays).
 */
/** FS-014: the open pixel, when the sender gave one (a Firmivra link, as every link). */
function openPixel(data: { openPixel?: string }, options: RenderOptions): Block[] {
  if (data.openPixel === undefined) return [];
  return [{ kind: 'pixel', url: link(data, 'openPixel', options) }];
}

function link<D extends object>(data: D, key: keyof D & string, options: RenderOptions): string {
  const value = field(data, key);
  const url =
    typeof value === 'string' && !/[\s\p{Cc}\p{Cf}]/u.test(value) ? URL.parse(value) : null;
  if (
    !url ||
    url.username !== '' ||
    url.password !== '' ||
    !(options.linkOrigins ?? []).includes(url.origin)
  ) {
    throw new NotifyTemplateError(`Template data needs ${key} as a link to a Firmivra site`);
  }
  return url.href;
}

/** For example "Tuesday, October 20, 2026 at 9:30 AM CDT", in the given zone. */
function dateTime<D extends object>(data: D, key: keyof D & string, timeZone: string): string {
  const value = field(data, key);
  const date = value instanceof Date ? value : new Date(Number.NaN);
  if (Number.isNaN(date.getTime())) throw new NotifyTemplateError(`Template data needs ${key}`);
  let formatted: string;
  try {
    formatted = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    throw new NotifyTemplateError('Template data needs an IANA time zone');
  }
  // Intl puts narrow and no-break spaces around the time; plain spaces read the same everywhere.
  return formatted.replace(/[\u00a0\u202f]/g, ' ');
}

/** A calendar date (YYYY-MM-DD) as "October 20, 2026"; it has no zone, so none is applied. */
function calendarDate(value: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = parts ? new Date(Date.UTC(+parts[1]!, +parts[2]! - 1, +parts[3]!)) : null;
  if (!date || date.toISOString().slice(0, 10) !== value) {
    throw new NotifyTemplateError('Template data needs dueOn as YYYY-MM-DD');
  }
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

/** At most `max` characters (whole code points), with an ellipsis when cut. */
function capped(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  const kept = chars.slice(0, max - 1).join('');
  return `${kept.trimEnd()}…`;
}

/** A Firm Sign request's title: one line, at most 200 characters (as the API accepts it). */
const esignTitle = (data: Pick<EsignNamed, 'title'>): string =>
  capped(required(data, 'title'), 200);

/** The request's own subject on one line, at most 200 characters; '' when there is none. */
function optionalSubject(data: { subject: string | null }): string {
  const value = field(data, 'subject');
  return typeof value === 'string' ? capped(oneLine(value), 200) : '';
}

/** The sender's own note, or null when there is none; at most 1000 characters. */
function optionalMessage(data: { message: string | null }): string | null {
  const value = field(data, 'message');
  const shown = typeof value === 'string' ? multiLine(value) : '';
  return shown ? capped(shown, 1000) : null;
}

// ---------- Blocks ----------

const text = (value: string): Block => ({ kind: 'text', text: value });
const small = (value: string): Block => ({ kind: 'small', text: value });
const button = (label: string, url: string): Block => ({ kind: 'button', label, url });
const secondaryButton = (label: string, url: string): Block => ({
  kind: 'button',
  label,
  url,
  secondary: true,
});
const quote = (label: string, value: string): Block => ({ kind: 'quote', label, text: value });

/**
 * Templates Review 3 M02: the firm's own words for an action's email, or the standard ones. Plain
 * text only (escaped); the template adds its link and button after them.
 */
function wordsOr(
  data: { words?: { subject: string; text: string } | undefined },
  subject: string,
  standard: () => Block[],
): { subject: string; blocks: Block[] } {
  const line = oneLine(data.words?.subject ?? '');
  const body = multiLine(data.words?.text ?? '');
  if (!line || !body) return { subject, blocks: standard() };
  return { subject: line, blocks: [ownWords(body)] };
}

/** The firm's own plain text as paragraphs, escaped. */
function ownWords(body: string): Block {
  const html = body
    .split('\n\n')
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  return { kind: 'html', html, text: body };
}

/** The task-specific words of a client request's secure link button (R2-19b/21). */
export const INTAKE_SECURE_LINK_ACTION = 'Fill Out This Form';
/** Its separate button to the same form in the portal, behind sign-in. */
export const INTAKE_PORTAL_ACTION = 'Complete in My Client Portal';

/**
 * Intake Forms Review 3, R2-19b/21: a client request's two ways in, when its email carries the
 * no-login secure link: "Fill Out This Form" to the link, a separate "Complete in My Client Portal"
 * to the form in the portal, and when the link stops working. Null without a link.
 */
function intakeSecureLink(
  data: { link: string; secureLink?: string; secureLinkExpiresAt?: Date },
  b: Branding,
  o: RenderOptions,
): { buttons: Block[]; note: Block } | null {
  if (field(data, 'secureLink') === undefined) return null;
  return {
    buttons: [
      button(INTAKE_SECURE_LINK_ACTION, link(data, 'secureLink', o)),
      text('Prefer to sign in? The same form is in your client portal.'),
      secondaryButton(INTAKE_PORTAL_ACTION, link(data, 'link', o)),
    ],
    note: small(
      `The secure link opens only this form and works until ${dateTime(data, 'secureLinkExpiresAt', b.timeZone)}. Opening it sends nothing: you submit when you are ready. A newer email from ${b.name} replaces this link.`,
    ),
  };
}

/**
 * Client Portal Review 3 R10: an invoice email's ways in. With its own link: "View or Pay
 * Invoice" (that one invoice, no sign-in) and a separate "Sign In to Client Portal". Without one,
 * the portal's button only.
 */
function invoiceActions(
  data: { link: string; secureLink?: string; secureLinkExpiresAt?: Date },
  b: Branding,
  o: RenderOptions,
  portalAction: string,
): { how: string; blocks: Block[] } {
  if (field(data, 'secureLink') === undefined) {
    return {
      how: 'Sign in to the client portal to see and pay it.',
      blocks: [button(portalAction, link(data, 'link', o))],
    };
  }
  return {
    how: 'View or pay it with the secure link below, no sign-in needed.',
    blocks: [
      button('View or Pay Invoice', link(data, 'secureLink', o)),
      text('Prefer to sign in? The same invoice is in your client portal.'),
      secondaryButton('Sign In to Client Portal', link(data, 'link', o)),
      small(
        `The secure link opens only this invoice and works until ${dateTime(data, 'secureLinkExpiresAt', b.timeZone)}.`,
      ),
    ],
  };
}

/** "Hi Sam," or, without a name, "Hello,". */
/** A text that already opens with its own greeting. */
const GREETS = /^(hello|hi|dear|good (morning|afternoon|evening))\b/i;

function hello(data: { name: string }): Block {
  const name = field(data, 'name');
  const shown = typeof name === 'string' ? oneLine(name) : '';
  return text(shown ? `Hi ${shown},` : 'Hello,');
}

function appointment(
  data: NotifyTemplates['appointment.booked'] | NotifyTemplates['appointment.lead-booked'],
  b: Branding,
  o: RenderOptions,
  intro: (firm: string) => string,
  subject: (firm: string) => string,
  /** P4-1: a lead has no portal: no link and no ask to confirm there. */
  portal = true,
): Content {
  const firm = b.name;
  // Review 2 (B7, B9): the firm's own words and the client instructions, when there are any.
  const words = (key: 'message' | 'instructions') => {
    const value = field(data, key);
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  const message = words('message');
  const instructions = words('instructions');

  let actionBlocks: Block[] = [];
  if (portal) {
    const apptLink = link(data as NotifyTemplates['appointment.booked'], 'link', o);
    const apptId = (field(data, 'appointmentId') ?? field(data, 'id')) as string | undefined;
    const status = (field(data, 'status') as string | undefined)?.toUpperCase();
    const isConfirmAsk =
      field(data as NotifyTemplates['appointment.booked'], 'confirmAsk') === true;

    const buildUrl = (action: string) => {
      try {
        const u = new URL(apptLink);
        u.searchParams.set('action', action);
        if (apptId) u.searchParams.set('id', apptId);
        return u.href;
      } catch {
        return apptLink;
      }
    };

    const confirmUrl = (field(data, 'confirmLink') as string) || buildUrl('confirm');
    const rescheduleUrl = (field(data, 'rescheduleLink') as string) || buildUrl('reschedule');
    const cancelUrl = (field(data, 'cancelLink') as string) || buildUrl('cancel');

    if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'NO_SHOW') {
      actionBlocks = [button('View appointment', apptLink)];
    } else if (isConfirmAsk) {
      actionBlocks = [
        button('Confirm / Accept', confirmUrl),
        button('Reschedule', rescheduleUrl),
        button('Cancel', cancelUrl),
        button('View appointment', apptLink),
      ];
    } else {
      actionBlocks = [
        button('View appointment', apptLink),
        button('Reschedule', rescheduleUrl),
        button('Cancel', cancelUrl),
      ];
    }
  }

  return {
    channel: 'email',
    subject: subject(firm),
    blocks: [
      hello(data),
      text(intro(firm)),
      ...(message ? [text(message)] : []),
      {
        kind: 'facts',
        rows: [
          ['What', required(data, 'title')],
          ['When', dateTime(data, 'startsAt', required(data, 'timeZone'))],
        ],
      },
      ...(instructions ? [text(`Instructions: ${instructions}`)] : []),
      // Review 2 (row 8): asked until the client confirms it.
      ...(portal && field(data as NotifyTemplates['appointment.booked'], 'confirmAsk') === true
        ? [text('Please confirm this appointment in your client portal.')]
        : []),
      ...(portal
        ? actionBlocks
        : [text('To change or cancel it, reply to this email or contact the firm.')]),
    ],
  };
}

/** Firm Sign's staff updates in plain words. */
const ESIGN_EVENT_TEXT: Record<EsignStaffEvent, (signer: string, title: string) => string> = {
  SENT: (_signer, title) => `"${title}" was sent to its recipients.`,
  VIEWED: (signer, title) => `${signer} opened "${title}".`,
  SIGNED: (signer, title) => `${signer} signed "${title}".`,
  COMPLETED: (_signer, title) => `Everyone has signed "${title}". The signed copy is filed.`,
  EXPIRED: (_signer, title) => `"${title}" expired before everyone signed.`,
  APPROVAL_REJECTED: (signer, title) => `${signer} asked for changes to "${title}".`,
  APPROVED: (_signer, title) =>
    `Everyone approved "${title}", but it could not be sent. Open it to fix and send it.`,
};

function esignEvent(data: NotifyTemplates['esign.staff-update']): EsignStaffEvent {
  const event = field(data, 'event');
  if (!ESIGN_STAFF_EVENTS.includes(event as EsignStaffEvent)) {
    throw new NotifyTemplateError('Template data needs event');
  }
  return event as EsignStaffEvent;
}

const NO_FORWARD = 'This link is for you only. Please do not forward this email.';

// ---------- Templates ----------

type Build<T extends NotifyTemplate> = (
  data: NotifyTemplates[T],
  branding: Branding,
  options: RenderOptions,
) => Content;

const TEMPLATES: { [T in NotifyTemplate]: Build<T> } = {
  // R3-R03: the already-rendered template is sent only to the member who asked for the test.
  'template.test-email': (d) => ({
    channel: 'email',
    subject: `Test: ${d.subject}`,
    blocks: [{ kind: 'html', html: d.body, text: d.body.replace(/<[^>]*>/g, ' ').trim() }],
  }),
  'template.test-sms': (d) => ({ channel: 'sms', text: d.body }),
  'staff.invite': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `You're invited to join ${firm} on Firmivra`,
      blocks: [
        hello(d),
        text(`${firm} invited you to its workspace on Firmivra.`),
        button('Accept the invitation', link(d, 'link', o)),
        small(
          `The link works once, until ${dateTime(d, 'expiresAt', b.timeZone)}. If you did not expect this invitation, you can ignore this email.`,
        ),
      ],
    };
  },

  'client.signup-email-code': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `Your ${firm} verification code`,
      blocks: [
        text(`Use this code to verify your email address for the ${firm} client portal:`),
        { kind: 'code', code: code(d) },
        small(
          'The code expires in a few minutes. Never share it. If you did not sign up, you can ignore this email.',
        ),
      ],
    };
  },

  // SM33: an Owner reset the member's two-factor sign-in; no link, no code.
  'staff.mfa-reset': (d, b) => ({
    channel: 'email',
    subject: `Your ${b.name} two-factor sign-in was reset`,
    blocks: [
      hello(d),
      text(
        `Your two-factor sign-in at ${b.name} was reset. You will set it up again when you next sign in.`,
      ),
      small(
        "If you didn't expect this, contact your firm right away. Nobody will ask for your codes.",
      ),
    ],
  }),

  // SM33: the member set up two-factor sign-in (Firmivra's own notice).
  'platform.mfa-enrolled': (d) => ({
    channel: 'email',
    subject: 'Two-factor sign-in set up',
    blocks: [
      hello(d),
      text('Two-factor sign-in was set up on your Firmivra account.'),
      small("If this wasn't you, contact your firm right away. Nobody will ask for your codes."),
    ],
  }),

  // SA-FRM-F06: Firmivra asks the firm's owner for information (Firmivra's own message).
  'platform.firm-info-request': (d, _b, options) => {
    const replyBy = field(d, 'replyBy');
    return {
      channel: 'email',
      subject: `Firmivra needs information about ${required(d, 'firmName')}`,
      blocks: [
        hello(d),
        text(
          `Firmivra needs some information about ${required(d, 'firmName')} (request ${required(d, 'reference')}).`,
        ),
        quote(required(d, 'subject'), requiredText(d, 'message')),
        ...(typeof replyBy === 'string'
          ? [text(`Please answer by ${calendarDate(replyBy)}.`)]
          : []),
        button('Answer in Firmivra', link(d, 'link', options)),
        small(
          "Sign in to your firm's workspace to answer and attach files: Settings > Requests from Firmivra.",
        ),
      ],
    };
  },

  'platform.firm-download-code': (d) => ({
    channel: 'email',
    subject: 'Your closed-firm download code',
    blocks: [
      text('Use this one-time code to access the closed-firm download page:'),
      { kind: 'code', code: code(d) },
      small(
        'The code expires in 10 minutes. Never share it. If you did not request it, ignore this email.',
      ),
    ],
  }),
  'platform.firm-download-link': (d, b, options) => ({
    channel: 'email',
    subject: 'Download access to your closed Firmivra workspace',
    blocks: [
      hello(d),
      text(`Download-only access opens ${dateTime(d, 'startsAt', b.timeZone)}.`),
      button('Open download page', link(d, 'link', options)),
      small(
        `This link expires ${dateTime(d, 'expiresAt', b.timeZone)}. You will verify your email before downloading.`,
      ),
    ],
  }),

  'staff.phone-code': (d, b) => ({
    channel: 'sms',
    text: `${code(d)} is your ${b.name} code to verify your mobile number. Never share it.`,
  }),

  'client.signup-sms-code': (d, b) => ({
    channel: 'sms',
    text: `${code(d)} is your ${b.name} verification code. Never share it.`,
  }),

  'client.already-registered': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `You already have a ${firm} client portal account`,
      blocks: [
        text(
          `Someone started a sign-up for the ${firm} client portal with this email address. You already have an account, so no new one was made.`,
        ),
        button('Sign in', link(d, 'signInLink', o)),
        small(
          'If you forgot your password, you can reset it from the sign-in page. If this was not you, you can ignore this email.',
        ),
      ],
    };
  },

  'client.signup-approved': (d, b, o) => {
    const firm = b.name;
    const c = wordsOr(d, `Your ${firm} client portal account is ready`, () => [
      hello(d),
      text(`${firm} approved your account. You can now sign in to the client portal.`),
    ]);
    return {
      channel: 'email',
      subject: c.subject,
      blocks: [...c.blocks, button('Sign in', link(d, 'signInLink', o))],
    };
  },

  // Client Portal Review 3 R15: the code for a new sign-in email, to that new address.
  'client.email-change-code': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `Your ${firm} verification code`,
      blocks: [
        text(`Use this code to confirm your new sign-in email for the ${firm} client portal:`),
        { kind: 'code', code: code(d) },
        small(
          'The code expires in a few minutes. Never share it. If you did not ask to change your email, you can ignore this email.',
        ),
      ],
    };
  },

  // R15: to the old address once the change is done. The new address is masked.
  'client.email-changed': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `Your ${firm} sign-in email was changed`,
      blocks: [
        text(`Your sign-in email was changed to ${d.maskedEmail}.`),
        text(`If this wasn't you, contact ${firm}.`),
      ],
    };
  },

  // R15: someone asked to make this address another login's sign-in email. No code, no name.
  'client.email-in-use': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `This email already has a ${firm} client portal account`,
      blocks: [
        text(
          `Someone asked to make this address the sign-in email of a ${firm} client portal login. This address already has its own account, so nothing was changed.`,
        ),
        button('Sign in', link(d, 'signInLink', o)),
        small(
          'If you forgot your password, you can reset it from the sign-in page. If this was not you, you can ignore this email.',
        ),
      ],
    };
  },

  // No reason, even if the firm wrote one (Rasel, q18).
  'client.signup-declined': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      ...wordsOr(d, `Your ${firm} client portal sign-up`, () => [
        hello(d),
        text(`${firm} did not approve your client portal sign-up.`),
        text(`If you have questions, please contact ${firm} directly.`),
      ]),
    };
  },

  // Fixed text only: the address is not verified yet, so nothing from the form may reach it
  // (else anyone could send Firmivra-signed text to any inbox). Later emails name the firm, once a
  // Super Admin has read the application.
  'firm-application.received': () => ({
    channel: 'email',
    subject: 'We received your Firmivra application',
    blocks: [
      text('Hello,'),
      text(
        "Thank you, we received your application. We review every application and we'll be in touch by email.",
      ),
    ],
  }),

  'firm-application.info-requested': (d, b, options) => ({
    channel: 'email',
    subject: 'Your Firmivra application: more information needed',
    blocks: [
      hello(d),
      text(
        `We are reviewing the application for ${required(d, 'legalName')} and need more information.`,
      ),
      quote('What we need', requiredText(d, 'message')),
      button('Send the information', link(d, 'link', options)),
      small(
        `The link is for this application only and works until ${dateTime(d, 'expiresAt', b.timeZone)}.`,
      ),
      ...(options.canReply ? [text('Questions? Reply to this email.')] : []),
    ],
  }),

  'firm-application.response-code': (d) => ({
    channel: 'email',
    subject: 'Your Firmivra application code',
    blocks: [
      hello(d),
      text('Use this code to answer the request about your Firmivra application:'),
      { kind: 'code', code: code(d) },
      small(
        'The code expires in 10 minutes. Never share it. If you did not ask for a code, you can ignore this email.',
      ),
    ],
  }),

  'firm-application.approved': (d, b, o) => ({
    channel: 'email',
    subject: 'Your Firmivra application is approved',
    blocks: [
      hello(d),
      text(
        `${required(d, 'legalName')} is approved on Firmivra. Activate your account to set up the firm's workspace.`,
      ),
      button('Activate your account', link(d, 'link', o)),
      small(`The link works once, until ${dateTime(d, 'expiresAt', b.timeZone)}.`),
    ],
  }),

  'firm-application.declined': (d) => ({
    channel: 'email',
    subject: 'Your Firmivra application',
    blocks: [
      hello(d),
      text(
        `Thank you for applying to Firmivra for ${required(d, 'legalName')}. We are not able to approve the application.`,
      ),
      quote('Reason', requiredText(d, 'reason')),
    ],
  }),

  // Client Portal Review 3 R08: no file name or content, only where to open it.
  'document.shared': (d, b, o) => ({
    channel: 'email',
    subject: `${b.name} shared a file with you`,
    blocks: [
      hello(d),
      text(`${b.name} shared a file with you in your client portal. Sign in to see it.`),
      button('Open the file', link(d, 'link', o)),
    ],
  }),

  'document.requested': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} requested a document`,
      blocks: [
        hello(d),
        text(`${firm} asked you to upload a document: ${required(d, 'title')}.`),
        ...(d.dueOn === null ? [] : [text(`Please upload it by ${calendarDate(d.dueOn)}.`)]),
        button('Open the client portal', link(d, 'link', o)),
      ],
    };
  },

  'document.requested-sms': (d, b, o) => ({
    channel: 'sms',
    text: `${b.name}: please upload ${required(d, 'title')}${
      d.dueOn === null ? '' : ` by ${calendarDate(d.dueOn)}`
    } in your client portal: ${link(d, 'link', o)}`,
  }),

  // BK-CP2: a new report in the portal, by its service's name; never the report itself.
  'report.published': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} shared a new report`,
      blocks: [
        hello(d),
        text(`${firm} shared a new report for ${required(d, 'title')} in your client portal.`),
        button('Open the client portal', link(d, 'link', o)),
      ],
    };
  },

  // Payroll Review 3 Flow-N8: a payroll report in the portal; a secure portal link only (never
  // an amount, a worker's name or the file).
  'payroll-report.published': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} shared a new payroll report`,
      blocks: [
        hello(d),
        text(`${firm} shared a new payroll report with you in your client portal.`),
        text('Sign in to your client portal to view it.'),
        button('Open the client portal', link(d, 'link', o)),
      ],
    };
  },

  // CP-3d: a new announcement in the portal, by its title; never its text.
  // An announcement may have no title: the notice then says only that there is one.
  'announcement.published': (d, b, o) => {
    const firm = b.name;
    const title = d.title.trim();
    return {
      channel: 'email',
      subject: `New announcement from ${firm}`,
      blocks: [
        hello(d),
        text(
          title
            ? `${firm} posted a new announcement in your client portal: ${title}.`
            : `${firm} posted a new announcement in your client portal.`,
        ),
        button('Read it in the client portal', link(d, 'link', o)),
      ],
    };
  },

  'announcement.published-sms': (d, b, o) => {
    const title = d.title.trim();
    return {
      channel: 'sms',
      text: `${b.name}: new announcement${title ? `, ${title}` : ''}. Read it in your client portal: ${link(d, 'link', o)}`,
    };
  },

  'appointment.booked': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) =>
        field(d, 'noticeKind') === 'CONFIRMED'
          ? `Your appointment with ${firm} has been confirmed.`
          : `Your appointment with ${firm} is booked.`,
      (firm) =>
        field(d, 'noticeKind') === 'CONFIRMED'
          ? `Appointment Confirmed with ${firm}`
          : `Your appointment with ${firm} is booked`,
    ),

  'appointment.changed': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) =>
        field(d, 'noticeKind') === 'RESCHEDULE'
          ? `Your appointment with ${firm} has been rescheduled. This is the new time:`
          : `Your appointment with ${firm} has changed. This is the new time:`,
      (firm) =>
        field(d, 'noticeKind') === 'RESCHEDULE'
          ? `Appointment Rescheduled with ${firm}`
          : `Your appointment with ${firm} has changed`,
    ),

  'appointment.reminder': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) => `This is a reminder of your appointment with ${firm}.`,
      (firm) => `Reminder: your appointment with ${firm}`,
    ),

  // A7: a configured Text reminder: the time and the portal link, with the reminder's own note
  // and the instructions shown in texts (B9), each kept short.
  'appointment.reminder-sms': (d, b, o) => {
    const words = (key: 'message' | 'instructions') => {
      const value = field(d, key);
      return typeof value === 'string' && value.trim() ? capped(oneLine(value), 300) : null;
    };
    const message = words('message');
    const instructions = words('instructions');
    return {
      channel: 'sms',
      text: [
        `${b.name}: reminder of your ${required(d, 'title')} on ${dateTime(d, 'startsAt', required(d, 'timeZone'))}.`,
        message,
        instructions ? `Instructions: ${instructions}` : null,
        `Details: ${link(d, 'link', o)}`,
      ]
        .filter(Boolean)
        .join(' '),
    };
  },

  // P4-1: a lead's own appointment, to the lead's email: no portal link, never a text.
  'appointment.lead-booked': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) => `Your appointment with ${firm} is booked.`,
      (firm) => `Your appointment with ${firm} is booked`,
      false,
    ),

  'appointment.lead-reminder': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) => `This is a reminder of your appointment with ${firm}.`,
      (firm) => `Reminder: your appointment with ${firm}`,
      false,
    ),

  'appointment.completed': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) => `Your appointment with ${firm} is complete.`,
      (firm) => `Your appointment with ${firm} is completed`,
    ),

  'appointment.no-show': (d, b, o) =>
    appointment(
      d,
      b,
      o,
      (firm) => `We missed you at your scheduled appointment with ${firm}.`,
      (firm) => `Missed appointment with ${firm}`,
    ),

  // Reports Review 3 row 02: a scheduled report is ready (its name and dates; the link signs in).
  'report.scheduled': (d, b, o) => ({
    channel: 'email',
    subject: `Report ready: ${required(d, 'title')}`,
    blocks: [
      hello(d),
      text(`A scheduled report is ready at ${b.name}.`),
      // Templates Review 3 M17: the firm's own message, when the schedule has one.
      ...(multiLine(d.message ?? '') ? [ownWords(multiLine(d.message ?? ''))] : []),
      {
        kind: 'facts',
        rows: [
          ['Report', required(d, 'title')],
          ['Dates', `${calendarDate(required(d, 'from'))} to ${calendarDate(required(d, 'to'))}`],
        ],
      },
      button('Open the report', link(d, 'link', o)),
    ],
  }),

  // Tax Planning Review 2 (Project Deadlines): a member's reminder, never the description.
  // Tasks T-D12: a task assigned to the member is coming due (its title and due date only).
  'task.reminder': (d, b, o) => ({
    channel: 'email',
    subject: `Reminder: ${required(d, 'title')} is due soon`,
    blocks: [
      hello(d),
      text(`This is a reminder of a task at ${b.name}.`),
      {
        kind: 'facts',
        rows: [
          ['Task', required(d, 'title')],
          [
            'Due',
            d.dueAt
              ? dateTime(d, 'dueAt', required(d, 'timeZone'))
              : calendarDate(required(d, 'dueOn')),
          ],
        ],
      },
      button('Open the task', link(d, 'link', o)),
    ],
  }),

  // Compliance Review 3 (Send Reminder Now): the deadline's name and official due date only.
  'compliance-deadline.reminder': (d, b, o) => ({
    channel: 'email',
    subject: `Reminder: ${required(d, 'title')} is due ${calendarDate(required(d, 'dueOn'))}`,
    blocks: [
      hello(d),
      text(`This is a reminder of a compliance deadline assigned to you at ${b.name}.`),
      {
        kind: 'facts',
        rows: [
          ['Deadline', required(d, 'title')],
          ['Official due date', calendarDate(required(d, 'dueOn'))],
        ],
      },
      button('Open the deadline', link(d, 'link', o)),
    ],
  }),
  'compliance-deadline.client-reminder': (d, b, o) => ({
    channel: 'email',
    subject: `Reminder: ${required(d, 'title')} is due ${calendarDate(required(d, 'dueOn'))}`,
    blocks: [
      hello(d),
      text(`This is a reminder from ${b.name} of a deadline on your account.`),
      {
        kind: 'facts',
        rows: [
          ['Deadline', required(d, 'title')],
          ['Due', calendarDate(required(d, 'dueOn'))],
        ],
      },
      text('Questions? Sign in to the client portal to send your firm a message.'),
      button('Open the client portal', link(d, 'link', o)),
    ],
  }),

  'project-deadline.reminder': (d, b, o) => ({
    channel: 'email',
    subject: `Reminder: ${required(d, 'title')} is due soon`,
    blocks: [
      hello(d),
      text(`This is a reminder of a project deadline at ${b.name}.`),
      {
        kind: 'facts',
        rows: [
          ['Deadline', required(d, 'title')],
          ['Due', dateTime(d, 'dueAt', required(d, 'timeZone'))],
        ],
      },
      button('View deadlines', link(d, 'link', o)),
    ],
  }),

  // Appointments Review 2 (P3): the firm cancelled it. The reason is the one staff gave for the
  // client (the Cancel dialog says so); internal notes never come here.
  'appointment.cancelled': (d, b, o) => {
    const firm = b.name;
    const reason = field(d, 'reason');
    const why = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    return {
      channel: 'email',
      subject: `Your appointment with ${firm} is cancelled`,
      blocks: [
        hello(d),
        text(`${firm} cancelled your appointment.`),
        {
          kind: 'facts',
          rows: [
            ['What', required(d, 'title')],
            ['When', dateTime(d, 'startsAt', required(d, 'timeZone'))],
          ],
        },
        ...(why ? [text(`Reason: ${why}`)] : []),
        text('To book another time, open your appointments or contact the firm.'),
        button('View appointments', link(d, 'link', o)),
      ],
    };
  },

  // Appointments A3 (R55): an earlier time opened for a client on the waitlist. The times only.
  'appointment.waitlist-offer': (d, b, o) => {
    const firm = b.name;
    const zone = required(d, 'timeZone');
    return {
      channel: 'email',
      subject: `An earlier appointment time is open with ${firm}`,
      blocks: [
        hello(d),
        text(`An earlier time opened for your appointment with ${firm}.`),
        {
          kind: 'facts',
          rows: [
            ['Earlier time', dateTime(d, 'offeredStartsAt', zone)],
            ['Your time now', dateTime(d, 'startsAt', zone)],
            ['Held for you until', dateTime(d, 'expiresAt', zone)],
          ],
        },
        text(
          'Your appointment stays at its current time unless you take the earlier one. Open your appointments to take it or let it go.',
        ),
        button('View appointments', link(d, 'link', o)),
      ],
    };
  },

  'invoice.sent': (d, b, o) => {
    const firm = b.name;
    const ways = invoiceActions(d, b, o, 'View invoice');
    return {
      channel: 'email',
      subject: `New invoice from ${firm}`,
      blocks: [
        hello(d),
        text(`${firm} sent you invoice ${required(d, 'invoiceNumber')}. ${ways.how}`),
        ...ways.blocks,
      ],
    };
  },

  // I-C02, I-N04: the invoice's number and due date, never an amount; the portal to pay it.
  'invoice.reminder': (d, b, o) => {
    const firm = b.name;
    const ways = invoiceActions(d, b, o, 'View and pay');
    return {
      channel: 'email',
      subject: `Reminder: invoice ${required(d, 'invoiceNumber')} is due ${calendarDate(required(d, 'dueOn'))}`,
      blocks: [
        hello(d),
        text(
          `This is a reminder that invoice ${required(d, 'invoiceNumber')} from ${firm} is due on ${calendarDate(required(d, 'dueOn'))}. ${ways.how}`,
        ),
        ...ways.blocks,
      ],
    };
  },
  'invoice.overdue': (d, b, o) => {
    const firm = b.name;
    const ways = invoiceActions(d, b, o, 'View and pay');
    return {
      channel: 'email',
      subject: `Invoice ${required(d, 'invoiceNumber')} is overdue`,
      blocks: [
        hello(d),
        text(
          `Invoice ${required(d, 'invoiceNumber')} from ${firm} was due on ${calendarDate(required(d, 'dueOn'))} and is still open. ${ways.how}`,
        ),
        ...ways.blocks,
      ],
    };
  },

  'payment.received': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} received your payment`,
      blocks: [
        hello(d),
        text(
          `Thank you. ${firm} received your payment for invoice ${required(d, 'invoiceNumber')}.`,
        ),
        button('View invoice', link(d, 'link', o)),
      ],
    };
  },
  // Q23 (IP-041): a bank payment the bank did not complete; no amount, no bank details.
  'payment.failed': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `Your payment to ${firm} did not go through`,
      blocks: [
        hello(d),
        text(
          `Your bank did not complete your payment for invoice ${required(d, 'invoiceNumber')} from ${firm}, so the invoice is still open. Sign in to the client portal to pay it again, by card or another bank account.`,
        ),
        button('View and pay', link(d, 'link', o)),
      ],
    };
  },

  // Services & Pricing Review 3: a real package order. No client name, no amount.
  'package-order.placed': (d, b, o) => ({
    channel: 'email',
    subject: `New package order at ${b.name}`,
    blocks: [
      hello(d),
      text(
        `A client placed an order for ${required(d, 'packageName')}. Its invoice is ${required(d, 'invoiceNumber')}.`,
      ),
      button('Open the client’s invoices', link(d, 'link', o)),
    ],
  }),
  // A $0 order is complete: the client reads what their screen says, never "Canceled".
  'package-order.confirmed': (d, b, o) => ({
    channel: 'email',
    subject: `Your order with ${b.name} is confirmed`,
    blocks: [
      hello(d),
      text(`Your order for ${required(d, 'packageName')} with ${b.name} is complete.`),
      { kind: 'facts', rows: [['Order status', required(d, 'status')]] },
      text('There is nothing to pay and no card was needed.'),
      button('View Your Order', link(d, 'link', o)),
    ],
  }),

  'begin-online.resume-link': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `Continue your request with ${firm}`,
      blocks: [
        text('Hello,'),
        text(`Here is your link to continue the request you started with ${firm}.`),
        button('Continue my request', link(d, 'link', o)),
        small(
          `The link works until ${dateTime(d, 'expiresAt', b.timeZone)}. A new link replaces this one. If you did not start a request, you can ignore this email.`,
        ),
      ],
    };
  },

  'lead.confirmation': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} received your request`,
      blocks: [
        text('Hello,'),
        text(
          `Thank you. ${firm} received your request for ${required(d, 'serviceName')} and will be in touch by email.`,
        ),
        small('If you did not send this request, you can ignore this email.'),
      ],
    };
  },

  'lead.received': (d, b, o) => {
    const client = typeof d.clientName === 'string' ? oneLine(d.clientName) : '';
    const service = required(d, 'serviceName');
    return {
      channel: 'email',
      subject: client
        ? `New Begin Online request: ${service} from ${client}`
        : `New Begin Online request: ${service}`,
      blocks: [
        text('Hello,'),
        text(
          client
            ? `${client} sent ${b.name} a new Begin Online request for ${service}. The answers and files stay in Firmivra; this email has none of them.`
            : `${b.name} has a new Begin Online request for ${service}.`,
        ),
        button('Review the request', link(d, 'link', o)),
      ],
    };
  },

  'intake.submitted-notice': (d, b, o) => {
    const client = typeof d.clientName === 'string' ? oneLine(d.clientName) : '';
    return {
      channel: 'email',
      subject: client
        ? `Intake form submitted: ${required(d, 'formTitle')} from ${client}`
        : `Intake form submitted: ${required(d, 'formTitle')}`,
      blocks: [
        text('Hello,'),
        text(
          `${client || 'A client'} submitted ${required(d, 'formTitle')} to ${b.name}. The answers and files stay in Firmivra; this email has none of them.`,
        ),
        button('Sign in to view the submission', link(d, 'link', o)),
        small('The link asks you to sign in to Firmivra and opens only for staff who may see it.'),
        text(`${b.name} added your address to its intake form notifications.`),
      ],
    };
  },

  'intake.received': (d, b) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} received your form`,
      blocks: [
        text('Hello,'),
        text(`Thank you. ${firm} received ${required(d, 'formTitle')}.`),
        text(
          `${firm} will contact you if anything else is needed. This email has none of your answers.`,
        ),
        small('If you did not send this form, you can ignore this email.'),
      ],
    };
  },

  'intake.lead-link': (d, b, o) => {
    const firm = b.name;
    const subject = field(d, 'subject');
    const shown = typeof subject === 'string' ? oneLine(subject) : '';
    const given = field(d, 'message');
    const message = typeof given === 'string' ? multiLine(given) : '';
    return {
      channel: 'email',
      subject: shown ? capped(shown, 200) : `${firm} sent you a form to fill in`,
      blocks: [
        ...(GREETS.test(message.trim()) ? [] : [text('Hello,')]),
        ...(message ? [text(message)] : []),
        text(`${firm} sent you ${required(d, 'formTitle')}. Open it with the secure link below.`),
        button('Open my form', link(d, 'link', o)),
        small(
          `The link works until ${dateTime(d, 'expiresAt', b.timeZone)}. A newer link from ${firm} replaces this one. If you were not expecting this form, you can ignore this email.`,
        ),
      ],
    };
  },

  'intake.sent': (d, b, o) => {
    const firm = b.name;
    const subject = field(d, 'subject');
    const shown = typeof subject === 'string' ? oneLine(subject) : '';
    const given = field(d, 'message');
    const message = typeof given === 'string' ? multiLine(given) : '';
    const due = field(d, 'dueOn');
    const expires = field(d, 'expiresAt');
    const secure = intakeSecureLink(d, b, o);
    return {
      channel: 'email',
      subject: shown ? capped(shown, 200) : `${firm} sent you a form to fill in`,
      blocks: [
        ...(GREETS.test(message.trim()) ? [] : [hello(d)]),
        ...(message ? [text(message)] : []),
        text(
          secure
            ? `${firm} sent you ${required(d, 'formTitle')}. Fill it out with the secure link below, no sign-in needed, or complete it in your client portal.`
            : `${firm} sent you ${required(d, 'formTitle')}. Open it in your client portal to fill it in, save it as you go and submit it.`,
        ),
        ...(typeof due === 'string' ? [text(`Please complete it by ${calendarDate(due)}.`)] : []),
        ...(secure ? secure.buttons : [button('Open my form', link(d, 'link', o))]),
        ...(expires instanceof Date
          ? [small(`The form can be filled in until ${dateTime(d, 'expiresAt', b.timeZone)}.`)]
          : []),
        ...(secure ? [secure.note] : []),
      ],
    };
  },

  'intake.reminder': (d, b, o) => {
    const firm = b.name;
    const due = field(d, 'dueOn');
    const expires = field(d, 'expiresAt');
    const secure = intakeSecureLink(d, b, o);
    return {
      channel: 'email',
      subject: `Reminder: ${capped(oneLine(required(d, 'formTitle')), 180)}`,
      blocks: [
        hello(d),
        text(
          secure
            ? `${firm} is still waiting for ${required(d, 'formTitle')}. Fill it out with the secure link below, no sign-in needed, or complete it in your client portal.`
            : `${firm} is still waiting for ${required(d, 'formTitle')}. Open it in your client portal to fill it in and submit it.`,
        ),
        ...(typeof due === 'string' ? [text(`Please complete it by ${calendarDate(due)}.`)] : []),
        ...(secure ? secure.buttons : [button('Open my form', link(d, 'link', o))]),
        ...(expires instanceof Date
          ? [small(`The form can be filled in until ${dateTime(d, 'expiresAt', b.timeZone)}.`)]
          : []),
        ...(secure ? [secure.note] : []),
      ],
    };
  },

  'client.portal-invite': (d, b, o) => {
    const firm = b.name;
    return {
      channel: 'email',
      subject: `${firm} invites you to its client portal`,
      blocks: [
        hello(d),
        text(
          `${firm} accepted your request. Create your client portal account with this email address to share documents, sign forms and message the firm.`,
        ),
        button('Create my account', link(d, 'signUpLink', o)),
      ],
    };
  },

  'client.portal-invitation': (d, b, o) => {
    const firm = b.name;
    const c = wordsOr(d, `${firm} invites you to its client portal`, () => [
      hello(d),
      text(
        `${firm} invites you to its client portal, where you can share documents, sign forms and message the firm. Create your account with this email address; ${firm} then approves it.`,
      ),
    ]);
    return {
      channel: 'email',
      subject: c.subject,
      blocks: [
        ...c.blocks,
        button('Accept the invitation', link(d, 'link', o)),
        small(
          `The link works until ${dateTime(d, 'expiresAt', b.timeZone)}. A new invitation replaces this one. If you did not expect it, you can ignore this email.`,
        ),
      ],
    };
  },

  'message.received': (d, b, o) => {
    const firm = b.name;
    // Review 2 (Messaging): the text only when the message was sent with it; the documents only
    // as their number, behind the portal sign-in.
    // Only an explicit `includesBody: true` (set when the message was sent with its text) shows
    // it; a stray `body` alone never does.
    const body = field(d, 'includesBody') === true ? field(d, 'body') : undefined;
    const documents = field(d, 'documents');
    const count = typeof documents === 'number' && documents > 0 ? documents : 0;
    // Review 3 F05: the protected PDFs (the password comes apart, from the firm) and what stayed
    // a portal link.
    const n = (k: 'attachedPdfs' | 'notAttached') => {
      const v = field(d, k);
      return typeof v === 'number' && v > 0 ? v : 0;
    };
    const attached = count ? n('attachedPdfs') : 0;
    const notAttached = count ? n('notAttached') : 0;
    return {
      channel: 'email',
      subject: `New message in ${firm}'s portal`,
      blocks: [
        hello(d),
        ...(typeof body === 'string' && body.trim()
          ? [text(`${firm} wrote:`), text(body)]
          : [text('You have a new message. Open it to read and reply.')]),
        ...(count
          ? [
              text(
                `It has ${count === 1 ? '1 document' : `${count} documents`}. Sign in to your portal to view ${count === 1 ? 'it' : 'them'}.`,
              ),
            ]
          : []),
        ...(attached
          ? [
              text(
                `${attached === 1 ? '1 PDF is' : `${attached} PDFs are`} attached, protected with the password ${firm} gives you separately (by phone or text, never by email).`,
              ),
            ]
          : []),
        ...(notAttached
          ? [
              text(
                `${notAttached === 1 ? '1 file' : `${notAttached} files`} could not be attached: open ${notAttached === 1 ? 'it' : 'them'} in your portal.`,
              ),
            ]
          : []),
        button('Read the message', link(d, 'link', o)),
      ],
    };
  },

  'lead.message-email': (d, b, o) => {
    const subject = field(d, 'subject');
    const shown = typeof subject === 'string' ? oneLine(subject) : '';
    const body = requiredText(d, 'body');
    const given = field(d, 'html');
    // Only images on the sites' own portal addresses; the sender checked they are this firm's.
    const images = (src: string) => (o.linkOrigins ?? []).some((origin) => firmImages(origin)(src));
    const formatted = typeof given === 'string' ? cleanEmailHtml(given, images) : '';
    return {
      channel: 'email',
      subject: shown ? capped(shown, 200) : `A message from ${b.name}`,
      blocks: [
        // Templates Review 3 M04: a message that greets the lead itself is not greeted twice.
        ...(GREETS.test(body.trim()) ? [] : [hello(d)]),
        emailHtmlHasContent(formatted) ? { kind: 'html', html: formatted, text: body } : text(body),
      ],
    };
  },

  'lead.message-sms': (d, b) => ({
    channel: 'sms',
    text: `${b.name}: ${requiredText(d, 'body')}`,
  }),

  'platform.message-email': (d) => ({
    channel: 'email',
    subject: capped(oneLine(requiredText(d, 'subject')), 200),
    blocks: [hello(d), text(requiredText(d, 'body'))],
  }),

  'platform.message-sms': (d) => ({
    channel: 'sms',
    text: `Firmivra: ${requiredText(d, 'body')}`,
  }),

  'esign.request': (d, b, o) => {
    const firm = b.name;
    const sender = required(d, 'senderName');
    const title = esignTitle(d);
    const message = optionalMessage(d);
    return {
      channel: 'email',
      subject: optionalSubject(d) || `${firm} asks you to sign "${title}"`,
      blocks: [
        hello(d),
        text(`${sender} at ${firm} asks you to sign "${title}".`),
        ...(d.signAgain === true
          ? [
              text(
                'The document was corrected after you signed it. Your earlier signature stays on the earlier version. Review the corrected document and sign it again.',
              ),
            ]
          : []),
        ...(message === null ? [] : [quote(`Message from ${sender}`, message)]),
        button('Review and sign', link(d, 'link', o)),
        small(NO_FORWARD),
        ...openPixel(d, o),
      ],
    };
  },

  'esign.code': (d, b) => ({
    channel: 'email',
    subject: `Your ${b.name} signing code`,
    blocks: [
      text(`Use this code to open "${esignTitle(d)}" from ${b.name}:`),
      { kind: 'code', code: code(d) },
      small(
        'The code expires in 15 minutes. Never share it. If you did not ask for a code, you can ignore this email.',
      ),
    ],
  }),

  'esign.reminder': (d, b, o) => {
    const title = esignTitle(d);
    return {
      channel: 'email',
      subject: `Reminder: ${b.name} is waiting for your signature`,
      blocks: [
        hello(d),
        text(`This is a reminder that ${b.name} asked you to sign "${title}".`),
        button('Review and sign', link(d, 'link', o)),
        small(NO_FORWARD),
        ...openPixel(d, o),
      ],
    };
  },

  'esign.expiring': (d, b, o) => {
    const title = esignTitle(d);
    return {
      channel: 'email',
      subject: `"${title}" from ${b.name} expires soon`,
      blocks: [
        hello(d),
        text(
          `The request from ${b.name} to sign "${title}" expires on ${dateTime(d, 'expiresAt', b.timeZone)}.`,
        ),
        button('Review and sign', link(d, 'link', o)),
        small(NO_FORWARD),
      ],
    };
  },

  'esign.completed': (d, b, o) => {
    const title = esignTitle(d);
    const copy = field(d, 'copyLink') !== undefined;
    return {
      channel: 'email',
      subject: `"${title}" is signed`,
      blocks: [
        hello(d),
        text(`Everyone has signed "${title}" for ${b.name}.`),
        ...(copy
          ? [
              button('Download your copy', link(d, 'copyLink', o)),
              small('The link works for 30 days and asks for a code we email you. ' + NO_FORWARD),
            ]
          : [
              text('You can find the signed copy in your client portal.'),
              button('Open the client portal', link(d, 'portalLink', o)),
            ]),
      ],
    };
  },

  // To the sender. Never the reason: it can hold client content.
  'esign.declined': (d, _b, o) => {
    const title = esignTitle(d);
    return {
      channel: 'email',
      subject: `"${title}" was declined`,
      blocks: [
        hello(d),
        text(`${required(d, 'signerName')} declined to sign "${title}".`),
        button('View the request', link(d, 'link', o)),
      ],
    };
  },

  // To the recipients. No reason.
  'esign.voided': (d, b) => {
    const title = esignTitle(d);
    return {
      channel: 'email',
      subject: `${b.name} cancelled "${title}"`,
      blocks: [
        hello(d),
        text(`${b.name} cancelled the request to sign "${title}". You do not need to do anything.`),
        text(`If you have questions, please contact ${b.name} directly.`),
      ],
    };
  },

  'esign.approval-requested': (d, _b, o) => {
    const title = esignTitle(d);
    return {
      channel: 'email',
      subject: `Approval needed: "${title}"`,
      blocks: [
        hello(d),
        text(`${required(d, 'senderName')} asks you to approve sending "${title}" for signature.`),
        button('Review the request', link(d, 'link', o)),
      ],
    };
  },

  'esign.staff-update': (d, _b, o) => {
    const title = esignTitle(d);
    const signerValue = field(d, 'signerName');
    const signer = (typeof signerValue === 'string' && oneLine(signerValue)) || 'A recipient';
    const event = esignEvent(d);
    const waiting = field(d, 'waitingOn');
    const next = Array.isArray(waiting)
      ? waiting
          .filter((n): n is string => typeof n === 'string')
          .map(oneLine)
          .filter(Boolean)
      : [];
    return {
      channel: 'email',
      subject: `Update on "${title}"`,
      blocks: [
        hello(d),
        text(ESIGN_EVENT_TEXT[event](signer, title)),
        ...(event === 'SIGNED' && next.length > 0
          ? [text(`Now waiting on ${next.join(', ')}.`)]
          : []),
        button('View the request', link(d, 'link', o)),
      ],
    };
  },
};

// ---------- Layout ----------

/**
 * Literal colours and type: mail clients ignore CSS variables. They mirror packages/ui (text,
 * muted, border, canvas, subtle, link, font-sans).
 */
const INK = {
  text: '#273444',
  muted: '#52647A',
  border: '#D6E3EF',
  canvas: '#F3F8FC',
  subtle: '#F8FAFC',
  surface: '#FFFFFF',
  link: '#005FCC',
  font: 'Arial, Helvetica, sans-serif',
} as const;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}

/** WCAG relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** White or dark text, whichever reads better on the colour (a firm may pick a light brand). */
function textOn(background: string): string {
  return contrast(background, INK.surface) >= contrast(background, INK.text)
    ? INK.surface
    : INK.text;
}

/** The logo only from a lasting https address. */
function logo(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Who sent it, and on a message the person can switch off (`canOptOut`, never ALWAYS_SENT) where
 * to do that: NotifyService reads the preferences since R6 step 5.
 */
function footer(branding: Branding, template: NotifyTemplate, canOptOut: boolean): string[] {
  return [
    branding.isFirm ? `Sent by ${branding.name} through Firmivra.` : 'Sent by Firmivra.',
    ...(!canOptOut || ALWAYS_SENT.has(template)
      ? []
      : ['You can turn off emails like this in your notification settings.']),
  ];
}

function plainText(blocks: Block[], brand: string, foot: string[]): string {
  const parts = blocks.map((block) => {
    switch (block.kind) {
      case 'text':
      case 'small':
        return block.text;
      case 'code':
        return `    ${block.code}`;
      case 'quote':
        return `${block.label}:\n${block.text.replace(/^/gm, '> ')}`;
      case 'facts':
        return block.rows.map(([label, value]) => `${label}: ${value}`).join('\n');
      case 'button':
        return `${block.label}:\n${block.url}`;
      case 'html':
        return block.text;
      case 'pixel':
        return '';
    }
  });
  return (
    [brand, ...parts.filter((part) => part !== ''), `--\n${foot.join('\n')}`].join('\n\n') + '\n'
  );
}

function htmlBody(blocks: Block[], b: Branding): string {
  const primary = b.primaryColor;
  const accent = b.accentColor;
  const linkColour = contrast(primary, INK.surface) >= 4.5 ? primary : INK.link;
  const p = 'margin:0 0 16px;';
  return blocks
    .map((block) => {
      switch (block.kind) {
        case 'text':
          return `<p style="${p}">${escapeHtml(block.text)}</p>`;
        case 'small':
          return `<p style="${p}font-size:14px;color:${INK.muted};">${escapeHtml(block.text)}</p>`;
        case 'code':
          return `<p style="margin:8px 0 24px;font:bold 32px/1.2 'Courier New',Courier,monospace;letter-spacing:6px;">${escapeHtml(block.code)}</p>`;
        case 'quote':
          return (
            `<p style="margin:0 0 4px;font-weight:bold;">${escapeHtml(block.label)}</p>` +
            `<div style="${p}padding:12px 16px;background:${INK.subtle};border-left:4px solid ${accent};">` +
            `${escapeHtml(block.text).replace(/\n/g, '<br>')}</div>`
          );
        case 'facts':
          return (
            `<table role="presentation" cellpadding="0" cellspacing="0" style="${p}border-collapse:collapse;">` +
            block.rows
              .map(
                ([label, value]) =>
                  `<tr><td style="padding:4px 16px 4px 0;color:${INK.muted};vertical-align:top;">${escapeHtml(label)}</td>` +
                  `<td style="padding:4px 0;font-weight:bold;">${escapeHtml(value)}</td></tr>`,
              )
              .join('') +
            '</table>'
          );
        case 'button': {
          const href = escapeHtml(block.url);
          if (block.secondary) {
            return (
              `<p style="margin:16px 0 24px;"><a href="${href}" style="display:inline-block;padding:11px 19px;` +
              `background:${INK.surface};color:${linkColour};border:1px solid ${linkColour};` +
              `border-radius:6px;font-weight:bold;text-decoration:none;">${escapeHtml(block.label)}</a></p>`
            );
          }
          return (
            `<p style="margin:24px 0;"><a href="${href}" style="display:inline-block;padding:12px 20px;` +
            `background:${primary};color:${textOn(primary)};border:1px solid ${contrast(primary, INK.surface) >= 1.5 ? primary : INK.border};` +
            `border-radius:6px;font-weight:bold;text-decoration:none;">${escapeHtml(block.label)}</a></p>` +
            `<p style="${p}font-size:14px;color:${INK.muted};">Or open this link: ` +
            `<a href="${href}" style="color:${linkColour};word-break:break-all;">${href}</a></p>`
          );
        }
        case 'html':
          return `<div style="${p}">${block.html}</div>`;
        case 'pixel':
          return `<img src="${escapeHtml(block.url)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;">`;
      }
    })
    .join('\n');
}

function html(subject: string, blocks: Block[], b: Branding, foot: string[]): string {
  const name = escapeHtml(b.name);
  const image = logo(b.logoUrl);
  const head = image
    ? `<img src="${escapeHtml(image)}" alt="${name}" height="40" style="display:block;height:40px;width:auto;border:0;margin:0 0 8px;">${name}`
    : name;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${INK.canvas};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${INK.canvas};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${INK.surface};border:1px solid ${INK.border};border-radius:8px;border-collapse:separate;">
<tr><td style="padding:20px 24px;background:${b.primaryColor};color:${textOn(b.primaryColor)};border-bottom:4px solid ${b.accentColor};border-radius:8px 8px 0 0;font:bold 20px/1.3 ${INK.font};">${head}</td></tr>
<tr><td style="padding:24px;color:${INK.text};font:16px/1.5 ${INK.font};">
${htmlBody(blocks, b)}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${INK.border};color:${INK.muted};font:12px/1.5 ${INK.font};">${foot.map(escapeHtml).join('<br>')}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
}

/**
 * Renders one message. Throws NotifyTemplateError for an unknown template or data the template
 * cannot use (a missing field, a link to anywhere but a Firmivra site, a bad date or time zone).
 */
export function render<T extends NotifyTemplate>(
  template: T,
  data: NotifyTemplates[T],
  branding: Branding,
  options: RenderOptions = {},
): RenderedEmail | RenderedSms {
  if (!Object.hasOwn(TEMPLATES, template)) {
    throw new NotifyTemplateError(`Unknown template ${template}`);
  }
  if (typeof data !== 'object' || data === null) {
    throw new NotifyTemplateError(`Template data missing for ${template}`);
  }
  if (branding.isFirm !== (TEMPLATE_SENDER[template] === 'firm')) {
    throw new NotifyTemplateError(
      `${template} is ${TEMPLATE_SENDER[template] === 'firm' ? "a firm's" : "Firmivra's own"} message`,
    );
  }
  const b: Branding = {
    ...branding,
    name: senderName(branding.name) || FIRMIVRA_BRANDING.name,
    primaryColor: hexColor(branding.primaryColor, FIRMIVRA_BRANDING.primaryColor),
    accentColor: hexColor(branding.accentColor, FIRMIVRA_BRANDING.accentColor),
  };
  const content = (TEMPLATES[template] as Build<T>)(data, b, options);
  if (content.channel === 'sms') {
    // A text the person can switch off says where, as the emails' footer does.
    const optOut =
      options.canOptOut === true && !ALWAYS_SENT.has(template)
        ? ' Turn off texts like this in your notification settings.'
        : '';
    return { channel: 'sms', text: oneLine(content.text + optOut) };
  }
  const subject = oneLine(content.subject);
  const foot = footer(b, template, options.canOptOut === true);
  return {
    channel: 'email',
    fromName: b.name,
    subject,
    text: plainText(content.blocks, b.name, foot),
    html: html(subject, content.blocks, b, foot),
  };
}
