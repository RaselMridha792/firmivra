import { type Expiry, expiryBody, expiryError } from '../../_components/expiry';
import {
  INTAKE_MESSAGE_MAX,
  type FormDeliveryChannel,
  type QuestionType,
  type ReminderSchedule,
  type SaveSendDraftRequest,
  type SendIntakeFormRequest,
} from '@firmivra/types';

/** Who the form goes to: a client or a lead from the firm's own lists. */
export interface Recipient {
  kind: 'CLIENT' | 'LEAD';
  id: string;
  name: string;
  /** For "Hi <first name>," in the default message. */
  firstName: string;
  email: string | null;
  phone: string | null;
  /** True for a client with an active portal login; a lead has no portal access. */
  portal: boolean;
}

/** A firm member for Assign To. */
export interface Member {
  userId: string;
  name: string;
}

export type FieldKey =
  'recipient' | 'formId' | 'channel' | 'subject' | 'message' | 'dueOn' | 'expiry';
export type FieldErrors = Partial<Record<FieldKey, string>>;

/** The line under Send Form, with where to fix the problem when there is a place for it. */
export interface SendNotice {
  text: string;
  tone: 'success' | 'error';
  link?: { href: string; label: string };
}

export const MESSAGE_MAX = INTAKE_MESSAGE_MAX;

export const CHANNEL_LABELS: Record<FormDeliveryChannel, string> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  PORTAL: 'Client Portal',
};

export interface ChannelState {
  available: boolean;
  /** The address under the option: the email, the phone, or why it can't be used. */
  detail: string;
}

/**
 * Whether the chosen recipient can receive the form this way, and the address shown, as the API
 * delivers today (Octavia's review, I2): a form reaches a client through their client portal
 * sign-in, by the portal alone or with its email copy; a lead by email, with a secure link to the
 * form (no sign-in). Text messages have no sender for intake forms yet, so those are refused
 * before Send, not after.
 */
export function channelState(
  recipient: Recipient | undefined,
  channel: FormDeliveryChannel,
): ChannelState {
  if (channel === 'SMS') return { available: false, detail: 'Not available for intake forms yet' };
  if (channel === 'PORTAL') {
    if (!recipient) return { available: true, detail: 'Send via client portal' };
    return recipient.portal
      ? { available: true, detail: 'Send via client portal' }
      : { available: false, detail: 'No portal access' };
  }
  if (!recipient) return { available: true, detail: 'Email address' };
  if (!recipient.email) return { available: false, detail: 'No email on file' };
  if (recipient.kind === 'LEAD') return { available: true, detail: recipient.email };
  return recipient.portal
    ? { available: true, detail: recipient.email }
    : { available: false, detail: 'Needs a portal sign-in first' };
}

/**
 * Why nothing can reach this recipient, and what to do, when no route is available; undefined
 * while one is. Shown under the routes so the dead end is explained before Send.
 */
export function noRouteReason(recipient: Recipient | undefined): string | undefined {
  if (!recipient) return undefined;
  const any = (['EMAIL', 'SMS', 'PORTAL'] as const).some(
    (c) => channelState(recipient, c).available,
  );
  if (any) return undefined;
  if (recipient.kind === 'LEAD')
    return `${recipient.name} has no email address, so the form can’t reach them. Add one on the lead, then send.`;
  return `${recipient.name} has no client portal sign-in yet, so an intake form can’t reach them. They can sign up on your portal, and you approve it under Sign-ups; then send the form.`;
}

/** The channel to keep after choosing a recipient: the current one if it works, else the first that does. */
export function usableChannel(
  recipient: Recipient,
  current: FormDeliveryChannel,
): FormDeliveryChannel {
  if (channelState(recipient, current).available) return current;
  const order: FormDeliveryChannel[] = ['EMAIL', 'SMS', 'PORTAL'];
  return order.find((c) => channelState(recipient, c).available) ?? current;
}

/** "Email (name@example.test)" for the summary. */
export function deliverySummary(
  recipient: Recipient | undefined,
  channel: FormDeliveryChannel,
): string {
  const state = channelState(recipient, channel);
  if (channel === 'PORTAL' || !recipient || !state.available) return CHANNEL_LABELS[channel];
  return `${CHANNEL_LABELS[channel]} (${state.detail})`;
}

/** The Ready to Send line for the chosen route. */
export function routeLine(recipient: Recipient | undefined, channel: FormDeliveryChannel): string {
  const who = recipient?.kind === 'LEAD' ? 'The lead' : 'The client';
  if (channel === 'SMS')
    return `${who} will receive a text message with a secure link to access and complete the form.`;
  if (channel === 'PORTAL')
    return `${who} will find the form in their client portal and complete it after signing in.`;
  if (recipient?.kind === 'LEAD')
    return 'The lead will receive an email with a secure link to complete the form, without signing in. A newer link replaces it.';
  return `${who} will receive an email that takes them to their client portal, where they sign in and complete the form.`;
}

export const defaultSubject = (formName: string | undefined) =>
  formName ? `Your ${formName}` : '';

/** A short default message; the staff member can rewrite it. */
export function defaultMessage(
  recipient: Recipient | undefined,
  formName: string | undefined,
  sender: string,
  firm: string,
): string {
  const hello = `Hi ${recipient?.firstName ?? 'there'},`;
  const ask = `Please complete your ${formName ?? 'intake form'} at your earliest convenience. It helps us prepare everything we need for you.`;
  return [
    hello,
    '',
    ask,
    '',
    'If you have any questions, feel free to reach out.',
    '',
    'Thank you,',
    sender,
    firm,
  ].join('\n');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-10" as "Oct 10, 2026" (no time zone shift: the date is a calendar day). */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const month = m ? MONTHS[m - 1] : undefined;
  return y && month && d ? `${month} ${d}, ${y}` : day;
}

/** Today in the browser's time zone, as YYYY-MM-DD. Call it from an event handler. */
export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SHORT_ANSWER: 'Short answer',
  PARAGRAPH: 'Paragraph',
  MULTIPLE_CHOICE: 'Multiple choice',
  CHECKBOXES: 'Checkboxes',
  DROPDOWN: 'Dropdown',
  DATE: 'Date',
  FILE_UPLOAD: 'File upload',
  NUMBER: 'Number',
  CURRENCY: 'Currency',
  EMAIL: 'Email',
  PHONE: 'Phone',
  YES_NO: 'Yes / No',
  SIGNATURE: 'Signature',
  SECTION_BREAK: 'Section break',
  INSTRUCTION_TEXT: 'Instructions',
};

/** Everything the screen has chosen, in one place for the request bodies. */
export interface SendChoices {
  recipient: Recipient | undefined;
  formId: string;
  channel: FormDeliveryChannel;
  subject: string;
  message: string;
  dueOn: string;
  /** EXPIRY-01: Default, a date and time in the firm's time zone, or Never. */
  expiry: Expiry;
  assignee: Member | undefined;
  reminders: boolean;
  allowSave: boolean;
  sendMeCopy: boolean;
  /** M05: the template the words came from, and its fields still to fill. */
  template?: { id: string; name: string; unresolved: string[] };
}

/** The template's `[fields]` nobody has replaced yet: they hold Send Form. */
export const unfilledFields = (c: Pick<SendChoices, 'template' | 'subject' | 'message'>) =>
  (c.template?.unresolved ?? []).filter((f) => `${c.subject}\n${c.message}`.includes(`[${f}]`));

const recipientRef = (r: Recipient) =>
  r.kind === 'CLIENT' ? { kind: 'CLIENT' as const, id: r.id } : { kind: 'LEAD' as const, id: r.id };

/** A send keeps only whether reminders are on; their times are the firm's (Intake Form Settings). */
const reminderBody = (c: SendChoices): ReminderSchedule => ({ enabled: c.reminders });

/** POST /business/intakes/send. Call only after `validate` found nothing. */
export function sendBody(
  c: SendChoices,
  recipient: Recipient,
  idempotencyKey: string,
  timeZone: string,
): SendIntakeFormRequest {
  return {
    idempotencyKey,
    recipient: recipientRef(recipient),
    formId: c.formId,
    channel: c.channel,
    subject: c.subject.trim(),
    message: c.message.trim(),
    dueOn: c.dueOn || null,
    ...expiryBody(c.expiry, timeZone),
    assignedUserId: c.assignee?.userId ?? null,
    reminders: reminderBody(c),
    allowSaveAndContinue: c.allowSave,
    sendMeCopy: c.channel === 'EMAIL' && c.sendMeCopy,
    ...(c.template ? { templateId: c.template.id } : {}),
  };
}

/** Save as Draft: whatever is filled in so far; nothing is sent. */
export function draftBody(c: SendChoices, timeZone: string): SaveSendDraftRequest {
  const subject = c.subject.trim();
  const message = c.message.trim();
  return {
    ...(c.recipient ? { recipient: recipientRef(c.recipient) } : {}),
    ...(c.formId ? { formId: c.formId } : {}),
    channel: c.channel,
    ...(subject ? { subject } : {}),
    ...(message ? { message } : {}),
    dueOn: c.dueOn || null,
    // A date not filled in yet is kept as the default; the time is checked when it is sent.
    ...(c.expiry.mode === 'AT' && !c.expiry.date ? {} : expiryBody(c.expiry, timeZone)),
    assignedUserId: c.assignee?.userId ?? null,
    reminders: reminderBody(c),
    allowSaveAndContinue: c.allowSave,
    sendMeCopy: c.channel === 'EMAIL' && c.sendMeCopy,
  };
}

/** What is still missing before Send Form, for the summary's "not ready" note. */
export function missingSteps(c: SendChoices, formChosen: boolean): string[] {
  const missing: string[] = [];
  if (!c.recipient) missing.push('choose a recipient');
  const open = unfilledFields(c);
  if (open.length > 0) missing.push(`replace ${open.map((f) => `[${f}]`).join(', ')}`);
  if (!formChosen) missing.push('choose a form');
  if (c.recipient && !channelState(c.recipient, c.channel).available)
    missing.push('choose a delivery method this recipient can receive');
  if (!c.subject.trim()) missing.push('add a subject');
  if (!c.message.trim()) missing.push('write a message');
  return missing;
}

/** The checks before Send Form; the request schema then catches what is left (length, characters). */
export function validate(
  c: SendChoices,
  kind: Recipient['kind'],
  formChosen: boolean,
  day: string,
  timeZone?: string,
): FieldErrors {
  const e: FieldErrors = {};
  if (!c.recipient) e.recipient = kind === 'CLIENT' ? 'Choose a client' : 'Choose a lead';
  if (!formChosen) e.formId = 'Choose a form';
  if (c.recipient && !channelState(c.recipient, c.channel).available)
    e.channel = 'Choose a delivery method this recipient can receive';
  if (!c.subject.trim()) e.subject = 'Enter a subject';
  if (!c.message.trim()) e.message = 'Enter a message';
  if (c.dueOn && c.dueOn < day) e.dueOn = 'Choose today or a later date';
  const expiry = expiryError(c.expiry, timeZone, c.dueOn);
  if (expiry) e.expiry = expiry;
  return e;
}
