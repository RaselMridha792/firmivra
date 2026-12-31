import { z } from 'zod';
import {
  ComplianceReminderChannel,
  ComplianceReminderStatus,
  ServiceScheduleCadence,
} from '../db-enums.js';
import { ComplianceDateTime, ComplianceDay } from './schemas.js';

// Compliance & Deadlines Review 3 (firmivra-team #91): client schedules by service (D01) and Send
// Reminder Now. A schedule only sets the firm's own target date: it never changes the statutory or
// official due date, the payment date or the reminders.

// ---------- D01: the schedule and its dates ----------

/**
 * How often, and by which day, the work on a service is done. The day is counted in the first
 * month of each period: every month, January/April/July/October, January/July, or January. A day
 * past the end of the month is its last day, so 31 is always the last day.
 */
export const ServiceSchedule = z.strictObject({
  cadence: ServiceScheduleCadence,
  dayOfMonth: z.number().int().min(1).max(31),
});
export type ServiceSchedule = z.infer<typeof ServiceSchedule>;

const PERIOD_MONTHS: Readonly<Record<ServiceScheduleCadence, number>> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  SEMI_ANNUAL: 6,
  ANNUAL: 12,
};
const PERIOD_TEXT: Readonly<Record<ServiceScheduleCadence, string>> = {
  MONTHLY: 'every month',
  QUARTERLY: 'January, April, July and October',
  SEMI_ANNUAL: 'January and July',
  ANNUAL: 'January',
};
export const SERVICE_CADENCE_LABEL: Readonly<Record<ServiceScheduleCadence, string>> = {
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  SEMI_ANNUAL: 'Twice a year',
  ANNUAL: 'Once a year',
};

const ordinal = (n: number) => {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${end}`;
};

/** "Quarterly, by the 15th of January, April, July and October". */
export const serviceScheduleText = (s: ServiceSchedule): string =>
  `${SERVICE_CADENCE_LABEL[s.cadence]}, by the ${
    s.dayOfMonth === 31 ? 'last day' : ordinal(s.dayOfMonth)
  } of ${PERIOD_TEXT[s.cadence]}`;

/** The scheduled day of the period the official due date (`YYYY-MM-DD`) falls in. */
export function scheduledDayFor(schedule: ServiceSchedule, officialDueOn: string): string {
  const [year = 0, month = 1] = officialDueOn.split('-').map(Number);
  const step = PERIOD_MONTHS[schedule.cadence];
  const first = Math.floor((month - 1) / step) * step;
  const last = new Date(Date.UTC(year, first + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, first, Math.min(schedule.dayOfMonth, last)))
    .toISOString()
    .slice(0, 10);
}

/**
 * The target date a schedule gives a deadline officially due on `officialDueOn`: the scheduled day
 * of its period, or the official due date itself when that day comes later. A target is never
 * after the official due date.
 */
export const serviceTargetOn = (schedule: ServiceSchedule, officialDueOn: string): string => {
  const on = scheduledDayFor(schedule, officialDueOn);
  return on < officialDueOn ? on : officialDueOn;
};

// ---------- D01: the one intake question that feeds a client's schedule ----------

/** The key of the fixed intake question every built-in service form asks. */
export const SERVICE_SCHEDULE_FIELD = 'serviceSchedule';
/** The question's answers, in order: `{CADENCE}_{day}` codes. */
export const SERVICE_SCHEDULE_OPTIONS: Readonly<Record<string, string>> = Object.fromEntries(
  (
    [
      ['MONTHLY', [5, 10, 15, 20, 31]],
      ['QUARTERLY', [15, 31]],
      ['SEMI_ANNUAL', [15, 31]],
      ['ANNUAL', [15, 31]],
    ] as const
  ).flatMap(([cadence, days]) =>
    days.map((dayOfMonth) => [
      `${cadence}_${dayOfMonth}`,
      serviceScheduleText({ cadence, dayOfMonth }),
    ]),
  ),
);

/** The schedule an intake answer names, or null for no answer or one that is not a choice. */
export function serviceScheduleOfAnswer(answer: unknown): ServiceSchedule | null {
  if (typeof answer !== 'string' || !Object.hasOwn(SERVICE_SCHEDULE_OPTIONS, answer)) return null;
  const at = answer.lastIndexOf('_');
  const parsed = ServiceSchedule.safeParse({
    cadence: answer.slice(0, at),
    dayOfMonth: Number(answer.slice(at + 1)),
  });
  return parsed.success ? parsed.data : null;
}

// ---------- D01: the firm defaults and a client's schedules ----------

export const ScheduleService = z.object({ id: z.uuid(), name: z.string() });
export type ScheduleService = z.infer<typeof ScheduleService>;

/** GET /business/compliance/service-schedules: each live service with the firm's default. */
export const FirmServiceSchedule = z.object({
  service: ScheduleService,
  /** Null when the firm set none: the authority's date is the target then. */
  schedule: ServiceSchedule.nullable(),
  updatedAt: ComplianceDateTime.nullable(),
});
export type FirmServiceSchedule = z.infer<typeof FirmServiceSchedule>;
export const FirmServiceScheduleList = z.object({ items: z.array(FirmServiceSchedule) });
export type FirmServiceScheduleList = z.infer<typeof FirmServiceScheduleList>;

/**
 * Where a target date comes from, first match wins: PORTAL (the client chose it in the portal),
 * CLIENT (the firm's staff set it for this client), INTAKE (the client's intake answer),
 * FIRM_DEFAULT, or AUTHORITY (no schedule: the official due date itself).
 */
export const ScheduleSource = z.enum(['PORTAL', 'CLIENT', 'INTAKE', 'FIRM_DEFAULT', 'AUTHORITY']);
export type ScheduleSource = z.infer<typeof ScheduleSource>;

/** Every schedule on file for a client's service, and the one that counts. */
export const ClientServiceSchedule = z.object({
  service: ScheduleService,
  /** The client's own preference, from the portal. Staff read it; only the client changes it. */
  portal: ServiceSchedule.nullable(),
  /** Set by staff for this client. */
  client: ServiceSchedule.nullable(),
  /** From the client's intake answer. */
  intake: ServiceSchedule.nullable(),
  firmDefault: ServiceSchedule.nullable(),
  source: ScheduleSource,
  /** The schedule that counts; null for AUTHORITY. */
  schedule: ServiceSchedule.nullable(),
});
export type ClientServiceSchedule = z.infer<typeof ClientServiceSchedule>;

/** GET /business/clients/{id}/compliance/schedules (Compliance view; Staff: assigned clients). */
export const ClientServiceSchedules = z.object({
  clientId: z.uuid(),
  items: z.array(ClientServiceSchedule),
});
export type ClientServiceSchedules = z.infer<typeof ClientServiceSchedules>;

/** Which schedule counts, by the fixed order (portal, client, intake, firm default, authority). */
export function effectiveSchedule(
  s: Pick<ClientServiceSchedule, 'portal' | 'client' | 'intake' | 'firmDefault'>,
): Pick<ClientServiceSchedule, 'source' | 'schedule'> {
  if (s.portal) return { source: 'PORTAL', schedule: s.portal };
  if (s.client) return { source: 'CLIENT', schedule: s.client };
  if (s.intake) return { source: 'INTAKE', schedule: s.intake };
  if (s.firmDefault) return { source: 'FIRM_DEFAULT', schedule: s.firmDefault };
  return { source: 'AUTHORITY', schedule: null };
}

/**
 * GET /portal/{firmSlug}/me/compliance/schedules: the signed-in client's services and their own
 * preference for each. The firm's own schedules are not shown here.
 */
export const MyServiceSchedule = z.object({
  service: ScheduleService,
  preference: ServiceSchedule.nullable(),
});
export type MyServiceSchedule = z.infer<typeof MyServiceSchedule>;
export const MyServiceSchedules = z.object({ items: z.array(MyServiceSchedule) });
export type MyServiceSchedules = z.infer<typeof MyServiceSchedules>;

/**
 * Why a deadline's target is that day: its schedule's source, or FIRM_DATE when the due date the
 * firm chose on this deadline comes before the scheduled day.
 */
export const ComplianceTargetSource = z.enum([...ScheduleSource.options, 'FIRM_DATE']);
export type ComplianceTargetSource = z.infer<typeof ComplianceTargetSource>;

/** GET /business/compliance/deadlines/{id}/target: the firm's target date and why it is that day. */
export const ComplianceTarget = z.object({
  deadlineId: z.uuid(),
  /** The service the schedule is for; null when the deadline is not tied to one service. */
  service: ScheduleService.nullable(),
  source: ComplianceTargetSource,
  /** The schedule on file, also when the date the firm chose counts before it. */
  schedule: ServiceSchedule.nullable(),
  targetOn: ComplianceDay,
  /** The official due date, which a schedule never moves. */
  officialDueOn: ComplianceDay,
});
export type ComplianceTarget = z.infer<typeof ComplianceTarget>;

// ---------- Send Reminder Now ----------

/**
 * Why a reminder cannot go out now: the deadline is closed or archived, nobody is assigned, or the
 * assignee can no longer be reached (not an active member, or no longer on this client).
 */
export const ReminderBlock = z.enum(['CLOSED', 'ARCHIVED', 'NO_ASSIGNEE', 'ASSIGNEE_UNAVAILABLE']);
export type ReminderBlock = z.infer<typeof ReminderBlock>;
/** Why the client cannot be included: the deadline is hidden from them, or they have no login. */
export const ReminderClientBlock = z.enum(['NOT_VISIBLE', 'NO_LOGIN']);
export type ReminderClientBlock = z.infer<typeof ReminderClientBlock>;

/** One person exactly as the reminder will reach them. */
export const ReminderRecipient = z.object({
  /** The member's user id, or the client login's id: sent back with the send. */
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  channels: z.array(ComplianceReminderChannel),
});
export type ReminderRecipient = z.infer<typeof ReminderRecipient>;

/** One recorded try of a reminder, by hand or on schedule, newest first. */
export const ReminderSend = z.object({
  id: z.uuid(),
  sentAt: ComplianceDateTime,
  /** Who sent it by hand; null for a scheduled reminder. */
  sentBy: z.string().nullable(),
  to: z.enum(['STAFF', 'CLIENT']),
  recipient: z.string(),
  channel: ComplianceReminderChannel,
  status: ComplianceReminderStatus,
  /** Set when a failed email went out later, on an automatic retry. */
  deliveredLaterAt: ComplianceDateTime.nullable(),
});
export type ReminderSend = z.infer<typeof ReminderSend>;

/** GET /business/compliance/deadlines/{id}/reminder-now (Compliance edit right). */
export const ReminderNowPreview = z.object({
  deadlineId: z.uuid(),
  blocked: ReminderBlock.nullable(),
  staff: ReminderRecipient.nullable(),
  client: ReminderRecipient.nullable(),
  /** Set when `client` is null. */
  clientBlocked: ReminderClientBlock.nullable(),
  history: z.array(ReminderSend),
});
export type ReminderNowPreview = z.infer<typeof ReminderNowPreview>;

/**
 * POST on the same path. `requestId` is made once per opened dialog: a second click, or a try
 * again after a failure, sends the same one, so nobody who was reached is reached twice. The
 * recipients are the previewed ones: 409 RECIPIENT_CHANGED when they are not any more.
 */
export const SendReminderNowRequest = z.strictObject({
  requestId: z.uuid(),
  staffUserId: z.uuid(),
  /** The client's login, only when the sender chose it; null leaves the client out. */
  clientAccountId: z.uuid().nullable(),
});
export type SendReminderNowRequest = z.input<typeof SendReminderNowRequest>;

/** The outcome for each recipient and channel; `failed` ones can be tried again. */
export const SendReminderNowResult = z.object({
  requestId: z.uuid(),
  results: z.array(
    z.object({
      to: z.enum(['STAFF', 'CLIENT']),
      recipient: z.string(),
      channel: ComplianceReminderChannel,
      status: ComplianceReminderStatus,
    }),
  ),
  failed: z.number().int(),
});
export type SendReminderNowResult = z.infer<typeof SendReminderNowResult>;
