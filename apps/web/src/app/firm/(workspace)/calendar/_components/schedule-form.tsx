'use client';

import {
  ApiRequestError,
  type AppointmentContact,
  AppointmentRecurrence,
  type AppointmentRecord,
  type AppointmentDraft,
  type MeetingMethod,
  type NamedItem,
  type ReminderChannel,
  type ReminderUnit,
  ScheduleAppointmentRequest,
  type SchedulingOptions,
  SERIES_SCOPE_LABELS,
  SeriesScope,
  type ServiceKind,
} from '@firmivra/types';
import {
  Button,
  Callout,
  Checkbox,
  Input,
  Radio,
  Select,
  Skeleton,
  Textarea,
  Toggle,
} from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarBlank,
  CaretDown,
  CaretRight,
  ClipboardText,
  Copy,
  Info,
  Lightbulb,
  MagnifyingGlass,
  NotePencil,
  Repeat,
  User,
  UsersThree,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, createElement, useEffect, useRef, useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { OriginLink } from '../../../../../components/origin-link';
import { useMe } from '../../../../../components/signed-in';
import { type PickedTemplate, TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { MultiPick } from '../../team/new/_components/multi-pick';
import { METHOD_LABELS, NOT_LOADED, SCHEDULING, STATUS_LOOKS } from './appointments-parts';
import { TONE_DOTS, TONE_NAMES, colourTone } from './colour';
import { remindersFromType } from './reminder-defaults';
import { addedType } from './new-type';
import { pickPrefill } from './prefill-type';
import { AttendeePicker } from './attendee-picker';
import { conflictOf, equipmentChoices, equipmentClashes } from './equipment';
import { StaffDayPanel } from './staff-day-panel';
import { isAgendaWords, isChangeWords, isReminderWords } from './appointment-template-fit';
import { localParts, todayIn, toInstant } from './time';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { CALENDAR_ERRORS } from './shared';

const TIME_ZONES: [string, string][] = [
  ['America/New_York', '(GMT-05:00) Eastern Time (ET)'],
  ['America/Chicago', '(GMT-06:00) Central Time (CT)'],
  ['America/Denver', '(GMT-07:00) Mountain Time (MT)'],
  ['America/Phoenix', '(GMT-07:00) Arizona'],
  ['America/Los_Angeles', '(GMT-08:00) Pacific Time (PT)'],
];

/** Every half hour from 6 AM to 9 PM. */
const REPEAT_LABEL = { DAILY: 'Every day', WEEKLY: 'Every week', MONTHLY: 'Every month' } as const;
/** A-X07 (B22): "every n days / weeks / months". */
const REPEAT_UNIT = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month' } as const;
/** 0 = Sunday, as the contract's weekdays. */
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The repeat in words: "Every 2 weeks on Mon, Wed, 6 times", "Every month, until Mar 31, 2027". */
function repeatText(f: {
  repeat: 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  weekdays: number[];
  ends: 'COUNT' | 'UNTIL';
  count: number;
  until: string;
}): string {
  if (f.repeat === 'NONE') return 'Does not repeat';
  const every =
    f.interval === 1 ? REPEAT_LABEL[f.repeat] : `Every ${f.interval} ${REPEAT_UNIT[f.repeat]}s`;
  const on =
    f.repeat === 'WEEKLY' && f.weekdays.length
      ? ` on ${[...f.weekdays]
          .sort((a, b) => a - b)
          .map((d) => WEEKDAY_SHORT[d])
          .join(', ')}`
      : '';
  const end =
    f.ends === 'COUNT'
      ? `, ${f.count} times`
      : f.until
        ? `, until ${new Date(`${f.until}T12:00:00`).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}`
        : '';
  return `${every}${on}${end}`;
}

/** `HH:MM` as the form shows it: 2:45 PM. */
const clockLabel = (value: string) => {
  const h = Number(value.slice(0, 2));
  const m = value.slice(3, 5);
  return `${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`;
};
// Review 2 (Appointments B5): quarter hours, so a start plus a 15- or 45-minute type is a choice
// (an end at 2:45 PM no longer falls back to the list's first time).
const TIMES = Array.from({ length: 61 }, (_, i) => {
  const minutes = 6 * 60 + i * 15;
  const value = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return { value, label: clockLabel(value) };
});
/** The times, with `current` added in order when it is not one of them (a saved 9:50 PM end). */
const timesWith = (current: string) =>
  !current || TIMES.some((t) => t.value === current)
    ? TIMES
    : [...TIMES, { value: current, label: clockLabel(current) }].sort((a, b) =>
        a.value.localeCompare(b.value),
      );

const UNITS: [ReminderUnit, string][] = [
  ['HOURS', 'hours before'],
  ['DAYS', 'days before'],
  ['WEEKS', 'weeks before'],
];

const SCHEDULE_ERRORS: Record<string, string> = {
  ...CALENDAR_ERRORS,
  SCHEDULING_CONFLICT: 'This time conflicts with the staff member’s calendar.',
  SAVE_CONFLICT:
    'Someone saved this appointment while you were editing. Reload to see their changes, then make yours again.',
  VIDEO_NOT_CONNECTED:
    'No video integration is connected, so a Zoom link cannot be made. Paste a link instead.',
  VIDEO_LINK_MISSING:
    'The staff member has no meeting link yet, so Generate Zoom Link has nothing to add. Paste a link, or add theirs in Settings > Availability.',
  SMS_UNAVAILABLE: 'Text reminders are not available for this firm or this contact.',
  // Review 2 (Save as Draft): a draft that was scheduled, deleted, or is another member's.
  NOT_FOUND:
    'This draft, or something it names, is no longer available. Check the form and try again.',
};

interface Reminder {
  on: boolean;
  amount: number;
  unit: ReminderUnit;
  /** Review 2 (B7): its own note to the client; blank sends the standard reminder. */
  note: string;
}

/** Review 2 (row 7): a reminder beyond a channel's own row (Email 2 hours before, too). */
interface MoreReminder {
  key: string;
  channel: ReminderChannel;
  amount: number;
  unit: ReminderUnit;
  note: string;
}
/** Review 2 (B2): how long an unsaved Schedule Appointment form is kept to come back to. */
const KEEP_MS = 2 * 60 * 60 * 1000;
/** The kept form's key: this exact address (new, a workspace's prefill, a draft or an edit). */
const keptKey = () => `fv-schedule-form:${window.location.pathname}${window.location.search}`;
/** The form kept for this address, when there is one still fresh; null otherwise. */
function readKept(): Form | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(keptKey());
    if (!raw) return null;
    const kept = JSON.parse(raw) as { at: number; form: Form };
    if (Date.now() - kept.at > KEEP_MS) {
      window.sessionStorage.removeItem(keptKey());
      return null;
    }
    // A1 and A2: a form kept before Other Attendees or Equipment has none.
    return {
      ...kept.form,
      attendees: kept.form.attendees ?? [],
      equipmentIds: kept.form.equipmentIds ?? [],
    };
  } catch {
    // Storage unavailable or unreadable: start from the form as it is.
    return null;
  }
}

/** An appointment keeps at most 10 reminders (the contract's limit). */
const MAX_REMINDERS = 10;
const reminderKey = () => Math.random().toString(36).slice(2, 10);

/**
 * A saved list of reminders as the card shows it: each channel's row takes its first reminder (the
 * longest before), and the others are Additional reminders.
 */
function splitReminders(
  saved: readonly { channel: string; amount: number; unit: ReminderUnit; note?: string | null }[],
  base: Record<ReminderChannel, Reminder>,
): { reminders: Record<ReminderChannel, Reminder>; moreReminders: MoreReminder[] } {
  const reminders = { ...base };
  const moreReminders: MoreReminder[] = [];
  for (const ch of ['EMAIL', 'SMS', 'PORTAL'] as const) {
    const mine = saved.filter((x) => x.channel === ch);
    const [first, ...rest] = mine;
    reminders[ch] = first
      ? { on: true, amount: first.amount, unit: first.unit, note: first.note ?? '' }
      : { ...reminders[ch], on: false };
    for (const r of rest)
      moreReminders.push({ key: reminderKey(), channel: ch, ...pick(r), note: r.note ?? '' });
  }
  return { reminders, moreReminders };
}
const pick = (r: { amount: number; unit: ReminderUnit }) => ({ amount: r.amount, unit: r.unit });

interface Form {
  contact: AppointmentContact | null;
  newContact: boolean;
  /** Appointments A1: the firm's other clients in a group appointment. */
  attendees: NamedItem[];
  name: string;
  email: string;
  phone: string;
  clientType: 'INDIVIDUAL' | 'BUSINESS';
  businessName: string;
  typeId: string;
  serviceId: string;
  date: string;
  start: string;
  end: string;
  timezone: string;
  method: MeetingMethod;
  officeId: string;
  roomId: string;
  /** Review 2 (A2): the equipment it books. */
  equipmentIds: string[];
  details: string;
  /** Review 2 (P1 row 1): an Other Video Meeting's platform; blank uses the type's. */
  otherVideoPlatform: string;
  generateVideoLink: boolean;
  videoUrl: string;
  staffUserIds: string[];
  status: 'PENDING' | 'CONFIRMED';
  color: string;
  allDay: boolean;
  internalNotes: string;
  clientInstructions: string;
  /** Review 2 (B9): where the client instructions show. */
  instructionsIn: { email: boolean; portal: boolean; sms: boolean };
  /** Review 2 (B7): the confirmation's own words; blank uses the type's, else the standard. */
  confirmationMessage: string;
  reminders: Record<ReminderChannel, Reminder>;
  /** Review 2 (row 7): reminders beyond each channel's row. */
  moreReminders: MoreReminder[];
  sendConfirmation: boolean;
  repeat: 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  /** A-X07 (B22): every n days, weeks or months (1 to 12). */
  interval: number;
  /** A-X07: weekly, the days of the week (0 = Sunday); none is the first appointment's day. */
  weekdays: number[];
  /** A-X07: the series ends after `count` appointments or on `until`. */
  ends: 'COUNT' | 'UNTIL';
  count: number;
  until: string;
}

type Repeat = Pick<Form, 'repeat' | 'interval' | 'weekdays' | 'ends' | 'count' | 'until'>;
const NO_REPEAT: Repeat = {
  repeat: 'NONE',
  interval: 1,
  weekdays: [],
  ends: 'COUNT',
  count: 4,
  until: '',
};

/** A record's or draft's recurrence as the form holds it (A-X07). */
function repeatOf(r: ReturnType<typeof AppointmentRecurrence.parse> | null | undefined): Repeat {
  if (!r || r.frequency === 'NONE') return NO_REPEAT;
  return {
    repeat: r.frequency === 'CUSTOM' ? 'WEEKLY' : r.frequency,
    interval: r.interval,
    weekdays: r.weekdays ?? [],
    ends: r.until ? 'UNTIL' : 'COUNT',
    count: r.count ?? 4,
    until: r.until ?? '',
  };
}

/** A new form; `at` is the date and hour picked on the calendar (`?date=&time=`). */
function blank(o: SchedulingOptions, at?: { date: string; time: string }): Form {
  const start = at?.time ?? '10:00';
  const end = `${String(Math.min(Number(start.slice(0, 2)) + 1, 23)).padStart(2, '0')}:${start.slice(3, 5)}`;
  return {
    contact: null,
    newContact: false,
    attendees: [],
    name: '',
    email: '',
    phone: '',
    clientType: 'INDIVIDUAL',
    businessName: '',
    typeId: '',
    serviceId: '',
    date: at?.date ?? todayIn(o.timezone),
    start,
    end,
    timezone: o.timezone,
    method: 'IN_PERSON',
    officeId: o.offices?.[0]?.id ?? '',
    roomId: '',
    equipmentIds: [],
    details: '',
    otherVideoPlatform: '',
    generateVideoLink: false,
    videoUrl: '',
    staffUserIds: o.staff[0] ? [o.staff[0].userId] : [],
    status: 'CONFIRMED',
    color: '',
    allDay: false,
    internalNotes: '',
    clientInstructions: '',
    instructionsIn: { email: true, portal: true, sms: false },
    confirmationMessage: '',
    reminders: {
      EMAIL: { on: true, amount: 1, unit: 'DAYS', note: '' },
      SMS: { on: o.smsEnabled, amount: 1, unit: 'DAYS', note: '' },
      PORTAL: { on: o.portalEnabled, amount: 1, unit: 'DAYS', note: '' },
    },
    moreReminders: [],
    sendConfirmation: false,
    ...NO_REPEAT,
  };
}

function fromRecord(r: AppointmentRecord, o: SchedulingOptions): Form {
  const start = localParts(r.startsAt, r.timezone);
  const end = localParts(r.endsAt, r.timezone);
  const base = blank(o);
  const { reminders, moreReminders } = splitReminders(r.reminders, base.reminders);
  return {
    ...base,
    contact: r.contact,
    attendees: r.attendees,
    typeId: r.type?.id ?? '',
    serviceId: r.service?.id ?? '',
    date: start.date,
    start: start.time,
    end: end.time,
    timezone: r.timezone,
    method: r.method,
    officeId: r.place.office?.id ?? '',
    roomId: r.place.room?.id ?? '',
    equipmentIds: r.equipment.map((e) => e.id),
    details: r.place.details ?? '',
    otherVideoPlatform: r.otherVideoPlatform ?? '',
    videoUrl: r.videoUrl ?? '',
    staffUserIds: r.staff.map((s) => s.userId),
    status: r.status === 'PENDING' ? 'PENDING' : 'CONFIRMED',
    color: r.color ?? '',
    allDay: r.allDay,
    internalNotes: r.internalNotes ?? '',
    clientInstructions: r.clientInstructions ?? '',
    instructionsIn: r.instructionsIn,
    confirmationMessage: r.confirmationMessage ?? '',
    reminders,
    moreReminders,
    ...repeatOf(r.recurrence),
  };
}

/**
 * Review 2 (Save as Draft): the form a saved draft holds (what `fields()` sent), over `base`
 * (the blank form, with the draft's client when it has one).
 */
function fromDraft(d: Record<string, unknown>, base: Form): Form {
  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
  const timezone = str('timezone') ?? base.timezone;
  const startsAt = str('startsAt');
  const endsAt = str('endsAt');
  const start = startsAt ? localParts(startsAt, timezone) : null;
  const end = endsAt ? localParts(endsAt, timezone) : null;
  const { reminders, moreReminders } = Array.isArray(d['reminders'])
    ? splitReminders(
        d['reminders'] as { channel: string; amount: number; unit: ReminderUnit }[],
        base.reminders,
      )
    : { reminders: base.reminders, moreReminders: base.moreReminders };
  return {
    ...base,
    typeId: str('typeId') ?? base.typeId,
    serviceId: str('serviceId') ?? base.serviceId,
    ...(start ? { date: start.date, start: start.time } : {}),
    ...(end ? { end: end.time } : {}),
    timezone,
    method: (str('method') as MeetingMethod | undefined) ?? base.method,
    officeId: str('officeId') ?? base.officeId,
    roomId: str('roomId') ?? base.roomId,
    equipmentIds: Array.isArray(d['equipmentIds'])
      ? (d['equipmentIds'] as string[])
      : base.equipmentIds,
    details: str('details') ?? base.details,
    otherVideoPlatform: str('otherVideoPlatform') ?? base.otherVideoPlatform,
    videoUrl: str('videoUrl') ?? base.videoUrl,
    staffUserIds: Array.isArray(d['staffUserIds'])
      ? (d['staffUserIds'] as string[])
      : base.staffUserIds,
    status: d['status'] === 'PENDING' ? 'PENDING' : base.status,
    color: str('color') ?? base.color,
    allDay: typeof d['allDay'] === 'boolean' ? d['allDay'] : base.allDay,
    internalNotes: str('internalNotes') ?? base.internalNotes,
    clientInstructions: str('clientInstructions') ?? base.clientInstructions,
    instructionsIn: {
      email:
        typeof d['instructionsInEmail'] === 'boolean'
          ? d['instructionsInEmail']
          : base.instructionsIn.email,
      portal:
        typeof d['instructionsInPortal'] === 'boolean'
          ? d['instructionsInPortal']
          : base.instructionsIn.portal,
      sms:
        typeof d['instructionsInSms'] === 'boolean'
          ? d['instructionsInSms']
          : base.instructionsIn.sms,
    },
    confirmationMessage: str('confirmationMessage') ?? base.confirmationMessage,
    reminders,
    moreReminders,
    sendConfirmation:
      typeof d['sendConfirmation'] === 'boolean' ? d['sendConfirmation'] : base.sendConfirmation,
    // A-X07: the draft's repeat, when it kept one the contract reads.
    ...repeatOf(AppointmentRecurrence.safeParse(d['recurrence']).data),
  };
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Advisory B11: why Generate Zoom Link is off and what to do. The settings open in a new tab, so
 * the appointment being written here is kept; Check again reads the firm's setup once more.
 */
function VideoNotice({
  connected,
  staffName,
  canConnect,
  canAddLink,
  onRecheck,
}: {
  connected: boolean;
  staffName: string;
  canConnect: boolean;
  canAddLink: boolean;
  onRecheck: () => void;
}) {
  const link = 'font-semibold text-link underline';
  return (
    <div data-testid="video-notice">
      <Callout icon={Info} tone="amber" surface="warning" size="compact">
        <span className="flex flex-col gap-1">
          {connected ? (
            <span>
              {staffName} has no meeting link yet, so Generate Zoom Link has nothing to add. Paste a
              link above
              {canAddLink
                ? ', or add theirs in Settings > Availability.'
                : ', or ask an Owner or Admin to add theirs in Settings > Availability.'}
            </span>
          ) : (
            <span>
              Zoom is not connected, so a link cannot be generated. Paste the meeting link above
              {canConnect
                ? ', or connect Zoom in Integrations.'
                : '. An Owner or Admin connects Zoom in Integrations.'}
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {connected && canAddLink ? (
              <a href="/settings/availability" target="_blank" rel="noopener" className={link}>
                Open Settings &gt; Availability (new tab)
              </a>
            ) : null}
            {!connected && canConnect ? (
              <a href="/integrations" target="_blank" rel="noopener" className={link}>
                Open Integrations (new tab)
              </a>
            ) : null}
            <button type="button" className={link} onClick={onRecheck}>
              Check again
            </button>
          </span>
        </span>
      </Callout>
    </div>
  );
}

function Section({
  title,
  note,
  icon,
  action,
  children,
  testId,
  id,
  small,
}: {
  title: string;
  /** "(Optional)", small after the title. */
  note?: string;
  /** The three small cards at the bottom (Related Items, Client Reminders, Recurrence). */
  small?: boolean;
  icon: typeof User;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={note ? `${title} ${note}` : title}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-divider bg-surface p-4 shadow-sm"
    >
      <div className={`flex items-center ${small ? 'gap-2' : 'gap-3'}`}>
        <span
          aria-hidden
          className={`flex shrink-0 items-center justify-center rounded-lg bg-action text-on-action ${small ? 'size-8' : 'size-9'}`}
        >
          {createElement(icon, { weight: 'fill', className: small ? 'size-4' : 'size-5' })}
        </span>
        <h2 className={`min-w-0 flex-1 font-bold text-heading ${small ? 'text-base' : 'text-lg'}`}>
          {title}
          {note ? (
            <>
              {' '}
              <span className="text-xs font-normal text-link">{note}</span>
            </>
          ) : null}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Two to four choices drawn as joined buttons (Individual / Business, In Person / Phone ...). */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  offered,
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange: (v: T) => void;
  /** Review 2 (B1): the choices the appointment type allows; the others are off. */
  offered?: readonly T[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1">
      <span className="text-sm font-medium text-text">{label}</span>
      <div className="flex overflow-hidden rounded-control border border-border">
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            disabled={!!offered && !offered.includes(v)}
            title={
              offered && !offered.includes(v) ? 'Not offered by this appointment type' : undefined
            }
            onClick={() => onChange(v)}
            className={`min-h-11 min-w-0 flex-1 border-r border-border px-2 text-sm leading-tight last:border-r-0 ${value === v ? 'bg-action font-semibold text-on-action' : 'bg-surface text-heading hover:bg-canvas'}`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Schedule Appointment (appointments-overview-and-calendar.jpg, guide §3-5, §11-12, §16): Create
 * New (`api.scheduling.schedule`, retry-safe) or Edit Existing (`updateDetails` with `version`),
 * with the Staff Availability panel, the Appointment Summary and the Pro Tip. A conflict
 * (409 SCHEDULING_CONFLICT) shows what clashes; an Owner or Admin may book anyway with a reason.
 */
/**
 * Review 2 (TX-F06): the form inside a workspace's side panel, not its own page: no page header or
 * drafts, no Save as Draft, nothing kept in the browser for the page's address; Schedule and
 * Cancel call back instead of leaving.
 */
export interface EmbeddedSchedule {
  onDone: (appointmentId: string) => void;
  onCancel: () => void;
}

export function ScheduleForm({
  record,
  at,
  prefill,
  cancelHref,
  taxPlanId,
  draftId,
  embedded,
}: {
  /** Review 2 (TX-F06): shown in a workspace's side panel (see EmbeddedSchedule). */
  embedded?: EmbeddedSchedule;
  record?: AppointmentRecord;
  /** Review 2 (Save as Draft): one of the member's drafts to reopen (`?draft=`). */
  draftId?: string;
  /** The date and hour picked on the calendar (`/calendar/new?date=&time=`). */
  at?: { date: string; time: string };
  /**
   * SH6: a service workspace's client and engagement (`?clientId=&engagementId=`). Tax Planning's
   * Schedule a Planning Consultation (C02) sends only its service (`?serviceId=`): the client is
   * then chosen in the form.
   */
  prefill?: {
    clientId?: string;
    engagementId?: string;
    serviceId?: string;
    taxReturnId?: string;
    /** Invoices Review 3 R06: the invoice a Schedule Follow-Up is about (`?invoiceId=`). */
    invoiceId?: string;
    /** Advisory A-04/A-10: the kind of service whose type to preselect (`?serviceKind=`). */
    serviceKind?: ServiceKind;
  };
  /** Where Cancel goes when a workspace opened the form (its `from`). */
  cancelHref?: string;
  /** C12 (Tax Planning Review 2): the planning plan this discussion is for. */
  taxPlanId?: string;
}) {
  const options = useApiQuery([...SCHEDULING, 'options'], () => api.scheduling.options());
  const draft = useApiQuery([...SCHEDULING, 'draft', draftId ?? ''], async () =>
    draftId ? api.scheduling.draft(draftId) : null,
  );
  const client = useApiQuery(
    [...SCHEDULING, 'prefill-client', prefill?.clientId ?? ''],
    async () => (prefill?.clientId ? api.clients.get(prefill.clientId) : null),
  );
  const engagement = useApiQuery(
    [...SCHEDULING, 'prefill-engagement', prefill?.engagementId ?? ''],
    async () => (prefill?.engagementId ? api.engagements.get(prefill.engagementId) : null),
  );
  const header = embedded ? null : (
    <>
      <ScheduleHeader editing={Boolean(record)} />
      {!record && !draftId && options.data ? <MyDrafts types={options.data.types} /> : null}
    </>
  );
  // Only the first load waits: a prefill that failed (no data) goes back to pending when a booking
  // refreshes the scheduling queries, and unmounting the form then would drop the booking's
  // success step (Advisory A-11: back to `from`).
  const waiting = !draft.isFetched || !client.isFetched || !engagement.isFetched;
  if (options.data && !waiting) {
    const c = client.data;
    // Review 2 (Save as Draft): a reopened draft brings its client as the form shows it.
    const fromDraftContact = draft.data?.contact;
    // Advisory A-04/A-10: the kind of service the opener sent (else the engagement's) picks the
    // type when the engagement's own service has none.
    const kind = prefill?.serviceKind ?? engagement.data?.service.kind;
    const start: Prefill | undefined = fromDraftContact
      ? { contact: fromDraftContact, serviceId: undefined }
      : c
        ? {
            contact: {
              kind: 'CLIENT',
              id: c.id,
              name: c.displayName,
              businessName: c.accountType === 'BUSINESS' ? c.displayName : null,
              email: c.email,
              phone: c.phone,
              clientType: c.accountType,
            },
            serviceId: engagement.data?.service.id ?? prefill?.serviceId,
            kind,
          }
        : prefill?.serviceId || kind
          ? { contact: undefined, serviceId: prefill?.serviceId, kind }
          : undefined;
    return (
      <FormBody
        options={options.data}
        record={record}
        at={at}
        prefill={start}
        cancelHref={cancelHref}
        taxPlanId={taxPlanId}
        linkReturnId={prefill?.taxReturnId}
        linkInvoiceId={prefill?.invoiceId}
        header={header}
        embedded={embedded}
        draft={draft.data ?? undefined}
      />
    );
  }
  if (draft.isError) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <Callout icon={Info} tone="amber" surface="warning" size="compact">
          This draft is no longer available: it was scheduled or deleted, or it is another member's.
        </Callout>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-4">
        {header}
        {['Client Information', 'Appointment Details', 'Staff & Status'].map((t) => (
          <Section key={t} title={t} icon={CalendarBlank}>
            {options.isPending ? (
              <Skeleton className="h-32" />
            ) : (
              <p className="rounded-lg bg-subtle p-4 text-sm text-muted">{NOT_LOADED}</p>
            )}
          </Section>
        ))}
      </div>
      <Section title="Staff Availability" icon={UsersThree}>
        {options.isPending ? (
          <Skeleton className="h-96" />
        ) : (
          <p className="rounded-lg bg-subtle p-4 text-sm text-muted">{NOT_LOADED}</p>
        )}
      </Section>
    </div>
  );
}

/**
 * Review 2 (Save as Draft): the member's saved drafts, each opened in the form again; scheduling
 * one deletes it. Nothing shows when there are none.
 */
function MyDrafts({ types }: { types: SchedulingOptions['types'] }) {
  const drafts = useApiQuery([...SCHEDULING, 'drafts'], () => api.scheduling.drafts());
  const items = drafts.data ?? [];
  if (!items.length) return null;
  const typeName = (id: unknown) => types.find((t) => t.id === id)?.name ?? 'No type yet';
  return (
    <section
      aria-label="Your saved drafts"
      data-testid="my-drafts"
      className="rounded-xl border border-divider bg-surface p-4"
    >
      <h2 className="mb-2 text-sm font-semibold text-heading">Your saved drafts</h2>
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-text">
              {/* Payroll Review 3 (F11): which client the draft is for, so it can be found again. */}
              <span className="font-medium text-heading">{d.contact?.name ?? 'No client yet'}</span>
              {' · '}
              {typeName(d.data['typeId'])} · saved{' '}
              {new Date(d.updatedAt).toLocaleString('en-US', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
            <Link
              href={`/calendar/new?draft=${d.id}`}
              className="font-semibold text-link hover:underline"
            >
              Continue
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ScheduleHeader({ editing }: { editing: boolean }) {
  return (
    <header className="flex flex-col gap-3">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
        <Link href="/calendar" className="text-link hover:underline">
          Appointments
        </Link>
        <CaretRight aria-hidden weight="bold" className="size-3 text-muted" />
        <span aria-current="page" className="font-semibold text-heading">
          {editing ? 'Edit Appointment' : 'Create Appointment'}
        </span>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/calendar"
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-action px-3 text-sm font-semibold text-action hover:bg-folder-surface"
          >
            <ArrowLeft aria-hidden weight="bold" className="size-4" />
            Back to Appointments
          </Link>
          <div className="min-w-0">
            <h1 data-testid="page-title" className="text-2xl font-bold text-heading">
              Schedule Appointment
            </h1>
            <p className="text-sm text-text">Create a new appointment or edit an existing one.</p>
          </div>
        </div>
        <nav
          aria-label="Create or edit"
          className="flex rounded-xl border border-divider bg-surface p-1"
        >
          <Link
            href="/calendar/new"
            aria-current={editing ? undefined : 'page'}
            className={`inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-semibold ${editing ? 'text-action hover:bg-folder-surface' : 'bg-action text-on-action'}`}
          >
            Create New
          </Link>
          <Link
            href="/calendar/list"
            aria-current={editing ? 'page' : undefined}
            className={`inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-semibold ${editing ? 'bg-action text-on-action' : 'text-action hover:bg-folder-surface'}`}
          >
            Edit Existing
          </Link>
        </nav>
      </div>
    </header>
  );
}

/**
 * What a service workspace fills in: the client, and the engagement's service with its type. Tax
 * Planning (C02) fills in only its service; the client is then chosen in the form.
 */
interface Prefill {
  contact: AppointmentContact | undefined;
  serviceId: string | undefined;
  /** Advisory A-04/A-10: the kind of service, for a type when that service has none. */
  kind?: ServiceKind | undefined;
}

/**
 * The blank form on the workspace's client and service; the first type of that service. Without
 * one (Advisory A-04/A-10; Tax Planning Review 3 R07): the first type of a service of the same
 * kind, else one named for that kind; with no service chosen, the type's own service (else the
 * first of that kind). The choice itself is pickPrefill (prefill-type.ts).
 */
function prefilled(o: SchedulingOptions, base: Form, p: Prefill): Form {
  const picked = pickPrefill(o, p);
  const serviceId = picked.serviceId;
  const typeId = picked.typeId ?? base.typeId;
  if (!p.contact) return { ...base, serviceId, typeId };
  return {
    ...base,
    contact: p.contact,
    name: p.contact.name,
    email: p.contact.email ?? '',
    phone: p.contact.phone ?? '',
    clientType: p.contact.clientType ?? 'INDIVIDUAL',
    businessName: p.contact.businessName ?? '',
    serviceId,
    typeId,
  };
}

function FormBody({
  options: o,
  record,
  at,
  prefill,
  cancelHref,
  taxPlanId,
  header,
  draft: savedDraft,
  linkReturnId,
  linkInvoiceId,
  embedded,
}: {
  embedded?: EmbeddedSchedule;
  options: SchedulingOptions;
  /** Review 2 (Save as Draft): the draft reopened here. */
  draft?: AppointmentDraft;
  record?: AppointmentRecord;
  at?: { date: string; time: string };
  prefill?: Prefill;
  cancelHref?: string;
  taxPlanId?: string;
  /** Review 2 (TX-F06): opened from a tax return, it is linked to that return. */
  linkReturnId?: string;
  /** Invoices Review 3 R06: opened from an invoice (Schedule Follow-Up), it links that invoice. */
  linkInvoiceId?: string;
  header: ReactNode;
}) {
  const router = useRouter();
  const [start] = useState<Form>(() => {
    if (record) return fromRecord(record, o);
    const base = prefill ? prefilled(o, blank(o, at), prefill) : blank(o, at);
    // A1: a draft names its attendees by id; the API gives their names back.
    return savedDraft
      ? { ...fromDraft(savedDraft.data, base), attendees: savedDraft.attendees }
      : base;
  });
  // Review 2 (B2): the unsaved form outlives leaving the page (Edit My Availability, Back): it is
  // kept for this exact address and given back on return, until it is saved, cancelled or
  // discarded. Browser storage only: nothing is sent, and a blocked storage keeps the old behaviour.
  // In a side panel the page's address is the workspace's: nothing is kept for it.
  const [kept] = useState<Form | null>(() => (embedded ? null : readKept()));
  const [form, setForm] = useState<Form>(() => kept ?? start);
  // Review 2 (TX-F06; F06 R56): Link to Tax Return, any of the client's returns, with or without
  // its service (the appointment names the exact return).
  const linkClientId = form.contact?.kind === 'CLIENT' ? form.contact.id : null;
  const [confirmationTemplate, setConfirmationTemplate] = useState<PickedTemplate | null>(null);
  // Templates M03, M14: the template the client instructions and each reminder note came from,
  // until edited, so saving records its use.
  const [textTemplates, setTextTemplates] = useState<
    Partial<Record<'instructions' | 'EMAIL' | 'SMS' | 'PORTAL', string>>
  >({});
  // Templates M03: on an existing appointment, the firm's words for the client's notice of this
  // change (a new time or place) and the template they came from; never kept on the appointment.
  const [changeMessage, setChangeMessage] = useState('');
  const [changeTemplate, setChangeTemplate] = useState<PickedTemplate | null>(null);
  // A-X07 (Business Advisory Review Two, B21): a client whose texts are stopped gets no text
  // reminder; the SMS row says why. Texts need the firm's SMS too.
  const textsStopped = form.contact?.kind === 'CLIENT' ? (form.contact.textsStopped ?? null) : null;
  const smsOk = o.smsEnabled && !textsStopped;
  const clientReturns = useApiQuery(
    ['tax-returns', 'for-appointment', linkClientId ?? ''],
    async () => (linkClientId ? api.taxReturns.listForClient(linkClientId) : []),
  );
  const linkable = clientReturns.data ?? [];
  const [linkReturn, setLinkReturn] = useState(linkReturnId ?? record?.related.taxReturn?.id ?? '');
  // The saved appointment's own return, kept while the client's list is not known.
  const savedReturn =
    record?.related.taxReturn &&
    record.related.taxReturn.id === linkReturn &&
    record.contact?.id === linkClientId &&
    !clientReturns.data
      ? record.related.taxReturn
      : null;
  // Another client: a return of the one before never carries over.
  const linkedReturn = savedReturn || linkable.some((r) => r.id === linkReturn) ? linkReturn : '';
  // Invoices Review 3 R06: the invoice this appointment is about: the one Schedule Follow-Up
  // sent, the saved appointment's, or a reopened draft's. Shown by its number as a link, sent
  // with the booking and kept on the appointment. Another client's invoice never carries over.
  const draftInvoiceId = (savedDraft?.data['related'] as { invoiceId?: unknown } | undefined)
    ?.invoiceId;
  const [linkInvoice, setLinkInvoice] = useState(
    linkInvoiceId ??
      record?.related.invoice?.id ??
      (typeof draftInvoiceId === 'string' ? draftInvoiceId : ''),
  );
  const invoiceLink = useApiQuery(['invoices', 'for-appointment', linkInvoice], async () =>
    linkInvoice ? api.invoices.get(linkInvoice) : null,
  );
  const linkedInvoice =
    linkInvoice && linkClientId && invoiceLink.data?.client.id === linkClientId
      ? { id: linkInvoice, number: invoiceLink.data.number }
      : linkInvoice && record?.related.invoice?.id === linkInvoice
        ? { id: linkInvoice, number: record.related.invoice.name }
        : null;
  // Its link goes with the booking only once it is looked up, so saving waits for that.
  const invoiceLinkPending =
    !!linkInvoice && !!linkClientId && !linkedInvoice && invoiceLink.isPending;
  // The tax return the same way, Try again included.
  const returnLinkPending =
    !!linkReturn &&
    !!linkClientId &&
    !linkedReturn &&
    !clientReturns.data &&
    clientReturns.isFetching;
  const linkPending = invoiceLinkPending || returnLinkPending;
  // Review 2 (row 9): Send Intake Form Before Appointment, on a new appointment for a client. Its
  // form follows the Related Service (that service's default form), else the appointment type's
  // required form, until the member picks one; on while there is such a form, until changed.
  const [intakeOn, setIntakeOn] = useState<boolean | null>(null);
  const [intakePick, setIntakePick] = useState('');
  const selectedType = o.types.find((t) => t.id === form.typeId);
  const serviceForm = form.serviceId
    ? (o.intakeForms.find((f) => f.serviceId === form.serviceId && f.serviceDefault)?.id ??
      o.intakeForms.find((f) => f.serviceId === form.serviceId)?.id)
    : undefined;
  const typeRequiredForm = selectedType?.requiredIntakeFormId ?? undefined;
  const typeServiceForm = selectedType?.serviceId
    ? (o.intakeForms.find((f) => f.serviceId === selectedType.serviceId && f.serviceDefault)?.id ??
      o.intakeForms.find((f) => f.serviceId === selectedType.serviceId)?.id)
    : undefined;
  const matchingNameForm =
    selectedType || form.serviceId
      ? o.intakeForms.find((f) => {
          const serviceName = o.services.find((s) => s.id === form.serviceId)?.name?.toLowerCase();
          const typeName = selectedType?.name?.toLowerCase();
          const formName = f.name.toLowerCase();
          return (
            (serviceName && formName.includes(serviceName)) ||
            (typeName && formName.includes(typeName))
          );
        })?.id
      : undefined;
  const fallbackForm = serviceForm ?? typeRequiredForm ?? typeServiceForm ?? matchingNameForm ?? '';
  const intakeFormId = o.intakeForms.some((f) => f.id === intakePick) ? intakePick : fallbackForm;
  const hasClient = linkClientId !== null;
  const sendIntake = hasClient && (intakeOn ?? Boolean(fallbackForm));
  // SH1: the workspace's Back asks first once something was changed here.
  const [initial] = useState(() => JSON.stringify(start));
  const dirty = JSON.stringify(form) !== initial;
  useUnsavedChanges(dirty);
  const [restored, setRestored] = useState(kept !== null);
  useEffect(() => {
    if (!dirty || embedded) return;
    try {
      window.sessionStorage.setItem(keptKey(), JSON.stringify({ at: Date.now(), form }));
    } catch {
      // Storage full or blocked: the form stays as it is on the page.
    }
  }, [form, dirty, embedded]);
  const forgetKept = () => {
    try {
      window.sessionStorage.removeItem(keptKey());
    } catch {
      // Nothing kept.
    }
  };
  const [copied, setCopied] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Review 2 (R2): editing one of a repeating series: which occurrences the change reaches.
  const [scope, setScope] = useState<SeriesScope>('THIS');
  // Advisory B11 (Octavia, Oct 25): Generate Zoom Link needs Zoom connected (Integrations) and the
  // first staff member's meeting link (Settings > Availability); the form says which is missing
  // and how to fix it, and never generates without both.
  const { role } = useFirm();
  const { me } = useMe();
  const queryClient = useQueryClient();
  const linkFor = form.staffUserIds[0];
  const linkMissing = !!o.videoProvider && !!linkFor && !o.meetingLinkStaff.includes(linkFor);
  const generating =
    form.method === 'VIDEO' && form.generateVideoLink && !!o.videoProvider && !linkMissing;
  const [search, setSearch] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  // Rasel (Oct 24): a new appointment starts from the chosen type's default reminders, still
  // editable; once a reminder is changed by hand (or when editing one), choosing a type leaves them.
  const remindersTouched = useRef(!!record);
  const [reminderNote, setReminderNote] = useState('');
  // The form as last drawn, for the type's reminders arriving after the choice.
  const formNow = useRef(form);
  useEffect(() => {
    formNow.current = form;
  }, [form]);
  const loadTypeReminders = (typeId: string, typeName: string) => {
    if (remindersTouched.current || !typeId) return;
    void api.scheduling
      .typeConfig(typeId)
      .then((config) => {
        const f = formNow.current;
        if (remindersTouched.current || f.typeId !== typeId) return;
        const { rows, extra, unavailable } = remindersFromType(
          config.defaultReminders,
          { EMAIL: true, SMS: o.smsEnabled, PORTAL: o.portalEnabled },
          f.reminders,
        );
        // Review 2 (row 7): every reminder of the type; beyond each channel's row, Additional.
        const moreReminders = extra.slice(0, MAX_REMINDERS - 3).map((r) => ({
          key: reminderKey(),
          channel: r.channel,
          amount: r.amount,
          unit: r.unit,
          note: r.note ?? '',
        }));
        setForm((now) =>
          now.typeId === typeId ? { ...now, reminders: rows, moreReminders } : now,
        );
        setReminderNote(
          [
            `From ${typeName}'s default reminders.`,
            unavailable.length
              ? `${unavailable.map((c) => (c === 'SMS' ? 'Text' : 'Portal')).join(' and ')} reminders are off for this firm.`
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        );
      })
      // A type without settings keeps the rows as they are.
      .catch(() => undefined);
  };
  // B19: the type ids before Create Appointment Type was opened; after Check again, the one new
  // id is the type just made, and is chosen.
  const typesBeforeRef = useRef<Set<string> | null>(null);
  const chooseType = (id: string, types = o.types) => {
    const t = types.find((x) => x.id === id);
    setForm((f) => {
      const end = t
        ? (() => {
            const m = minutesOf(f.start) + t.durationMinutes;
            return `${String(Math.min(Math.floor(m / 60), 23)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          })()
        : f.end;
      // Review 2 (B1): the type's method applies when the current one is not among its methods.
      const method =
        t && t.methods.length && !t.methods.includes(f.method)
          ? (t.methods[0] ?? f.method)
          : f.method;
      return { ...f, typeId: id, end, method, serviceId: f.serviceId || t?.serviceId || '' };
    });
    if (t) loadTypeReminders(t.id, t.name);
  };
  const checkTypes = async () => {
    const fresh = await api.scheduling.options();
    queryClient.setQueryData([...SCHEDULING, 'options'], fresh);
    const added = addedType(typesBeforeRef.current, fresh.types);
    if (added) {
      typesBeforeRef.current = null;
      chooseType(added, fresh.types);
    } else {
      setForm((f) => {
        const t = fresh.types.find((x) => x.id === f.typeId);
        if (t && t.methods.length > 0 && !t.methods.includes(f.method)) {
          return { ...f, method: t.methods[0]! };
        }
        return f;
      });
    }
  };

  const [draftId, setDraftId] = useState<string | null>(savedDraft?.id ?? null);
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const [panelStaff, setPanelStaff] = useState(form.staffUserIds[0] ?? o.staff[0]?.userId ?? '');
  // Octavia's A5: the contact typed here saved as a client of the firm, then chosen for this
  // appointment; every other entry on the form stays as it is.
  const [clientNote, setClientNote] = useState('');
  const saveClient = useApiMutation(() =>
    api.clients.create({
      accountType: form.clientType,
      displayName: form.name.trim(),
      email: form.email.trim(),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      ...(form.clientType === 'BUSINESS' && form.businessName.trim()
        ? { profile: { businessName: form.businessName.trim() } }
        : {}),
    }),
  );
  const onSaveClient = () => {
    const problem = !form.name.trim()
      ? 'Enter the name first.'
      : !/^\S+@\S+\.\S+$/.test(form.email.trim())
        ? 'Enter a valid email first.'
        : '';
    setClientNote(problem);
    if (problem) return;
    saveClient.mutate(undefined, {
      onSuccess: (client) => {
        setForm((f) => ({
          ...f,
          newContact: false,
          contact: {
            kind: 'CLIENT',
            id: client.id,
            name: client.displayName,
            businessName: f.clientType === 'BUSINESS' ? f.businessName.trim() || null : null,
            email: client.email,
            phone: client.phone,
            clientType: client.accountType,
          },
        }));
        setErrors(({ contact: _contact, ...rest }) => rest);
        setClientNote(
          `${client.displayName} is saved as a client and chosen for this appointment.`,
        );
      },
    });
  };
  // Review 2 (B9): a new appointment's "Show client instructions in" starts from its client: Email
  // when they have an email, Portal when they have a portal login, Text only when they agreed to
  // appointment texts (and the firm sends texts); a lead has no portal and gets no texts. Once
  // changed by hand (or when editing), a contact chosen later leaves them.
  const instructionsTouchedRef = useRef(!!record);
  const chooseContact = (c: AppointmentContact) => {
    setForm((f) => ({
      ...f,
      contact: c,
      ...(instructionsTouchedRef.current
        ? {}
        : {
            instructionsIn: {
              email: !!c.email,
              portal: c.kind === 'CLIENT' && (c.portal ?? true),
              sms: c.kind === 'CLIENT' && !!c.textOptIn && o.smsEnabled,
            },
          }),
    }));
    setNote('');
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setNote('');
  };
  // Review 2 (B5): a new start keeps the appointment's length: the end moves with it (the
  // type's length when the end was not after the start), never past the end of the day.
  const moveStart = (start: string) => {
    setForm((f) => {
      const length = minutesOf(f.end) - minutesOf(f.start);
      const keep =
        length > 0 ? length : (o.types.find((t) => t.id === f.typeId)?.durationMinutes ?? 0);
      if (!keep) return { ...f, start };
      const m = Math.min(minutesOf(start) + keep, 23 * 60 + 59);
      const end = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      return { ...f, start, end };
    });
    setNote('');
  };
  const setReminders = (next: Form['reminders']) => {
    remindersTouched.current = true;
    setReminderNote('');
    set('reminders', next);
  };
  const setMoreReminders = (next: MoreReminder[]) => {
    remindersTouched.current = true;
    setReminderNote('');
    set('moreReminders', next);
  };
  const contacts = useApiQuery([...SCHEDULING, 'contacts', search], () =>
    search.trim().length >= 2
      ? api.scheduling.contacts({ search: search.trim() })
      : Promise.resolve([]),
  );
  const type = o.types.find((t) => t.id === form.typeId);
  const startsAt = toInstant(form.date, form.allDay ? '00:00' : form.start, form.timezone);
  const endsAt = toInstant(form.date, form.allDay ? '23:59' : form.end, form.timezone);
  const minutes = minutesOf(form.end) - minutesOf(form.start);
  const rooms = (o.rooms ?? []).filter((r) => !form.officeId || r.officeId === form.officeId);
  // R02: rooms conflict check before save so occupied rooms show unavailable and are not selectable.
  const roomConflicts = useQuery({
    queryKey: ['scheduling', 'room-conflicts', form.officeId, startsAt, endsAt, record?.id],
    queryFn: async () => {
      if (form.method !== 'IN_PERSON' || !form.officeId || !startsAt || !endsAt) return [];
      const occupied = new Set<string>();
      for (const r of rooms) {
        try {
          const res = await api.scheduling.checkConflicts({
            staffUserIds: form.staffUserIds.length ? form.staffUserIds : [o.staff[0]!.userId],
            startsAt,
            endsAt,
            roomId: r.id,
            ...(record?.id ? { excludeAppointmentId: record.id } : {}),
          });
          if (res.conflicts.some((c) => c.kind === 'ROOM')) {
            occupied.add(r.id);
          }
        } catch {
          // ignore
        }
      }
      return [...occupied];
    },
    enabled: form.method === 'IN_PERSON' && !!form.officeId && !!startsAt && !!endsAt,
  });

  const selectedRoomOccupied = Boolean(
    form.roomId &&
    roomConflicts.data?.includes(form.roomId) &&
    form.roomId !== record?.place.room?.id,
  );
  const effectiveRoomId = selectedRoomOccupied ? '' : form.roomId;

  // Review 2 (A2): the items this place can book; an item that no longer suits it is left out.
  const items = equipmentChoices(o.equipment, record?.equipment ?? [], form.method, form.officeId);
  const equipmentIds = form.equipmentIds.filter((id) => items.some((i) => i.value === id));

  const contactInput = () =>
    form.newContact
      ? {
          kind: 'CONTACT' as const,
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          clientType: form.clientType,
          businessName: form.businessName.trim() || null,
        }
      : form.contact?.id && form.contact.kind !== 'CONTACT'
        ? { kind: form.contact.kind, id: form.contact.id }
        : null;

  const fields = () => ({
    // Review 2 (TX-F06): Link to Tax Return (kept as the return's engagement); null takes it off.
    // Invoices Review 3 R06: the linked invoice the same way.
    ...(linkClientId &&
    (linkedReturn || record?.related.taxReturn || linkedInvoice || record?.related.invoice)
      ? {
          related: {
            ...(linkedReturn || record?.related.taxReturn
              ? { taxReturnId: linkedReturn || null }
              : {}),
            ...(linkedInvoice || record?.related.invoice
              ? { invoiceId: linkedInvoice?.id ?? null }
              : {}),
          },
        }
      : {}),
    contact: contactInput(),
    // A1: the other attendees as the form names them (an edit replaces them).
    attendeeClientIds: form.newContact ? [] : form.attendees.map((a) => a.id),
    typeId: form.typeId,
    serviceId: form.serviceId || null,
    startsAt,
    endsAt,
    timezone: form.timezone,
    allDay: form.allDay,
    method: form.method,
    officeId: form.method === 'IN_PERSON' ? form.officeId || null : null,
    roomId: form.method === 'IN_PERSON' ? effectiveRoomId || null : null,
    equipmentIds,
    details: form.details.trim() || null,
    // Blank: the appointment type's platform (the API refuses OTHER with neither).
    otherVideoPlatform:
      form.method === 'OTHER' ? form.otherVideoPlatform.trim() || null : undefined,
    generateVideoLink: generating,
    videoUrl:
      form.method === 'VIDEO' && !generating && form.videoUrl.trim() ? form.videoUrl.trim() : null,
    staffUserIds: form.staffUserIds,
    status: form.status,
    color: form.color || null,
    internalNotes: form.internalNotes.trim() || null,
    clientInstructions: form.clientInstructions.trim() || null,
    instructionsInEmail: form.instructionsIn.email,
    instructionsInPortal: form.instructionsIn.portal,
    instructionsInSms: form.instructionsIn.sms,
    confirmationMessage: form.confirmationMessage.trim() || null,
    reminders: [
      ...(['EMAIL', 'SMS', 'PORTAL'] as const)
        .filter((ch) => form.reminders[ch].on && (ch !== 'SMS' || smsOk))
        .map((ch) => ({
          channel: ch,
          amount: form.reminders[ch].amount,
          unit: form.reminders[ch].unit,
          note: form.reminders[ch].note.trim() || null,
        })),
      ...form.moreReminders
        .filter((r) =>
          r.channel === 'SMS' ? smsOk : r.channel === 'PORTAL' ? o.portalEnabled : true,
        )
        .map(({ channel, amount, unit, note }) => ({
          channel,
          amount,
          unit,
          note: note.trim() || null,
        })),
    ]
      .filter(
        (r, i, all) =>
          all.findIndex(
            (x) => x.channel === r.channel && x.amount === r.amount && x.unit === r.unit,
          ) === i,
      )
      .slice(0, MAX_REMINDERS),
    sendConfirmation: form.sendConfirmation,
    // A-X07 (B22): every n days, weeks or months, on weekdays, ending after n or on a date.
    ...(form.repeat === 'NONE'
      ? {}
      : {
          recurrence: {
            frequency: form.repeat,
            interval: form.interval,
            ...(form.repeat === 'WEEKLY' && form.weekdays.length
              ? { weekdays: [...form.weekdays].sort((a, b) => a - b) }
              : {}),
            ...(form.ends === 'UNTIL' ? { until: form.until } : { count: form.count }),
          },
        }),
  });

  const check = () => {
    const found: Record<string, string> = {};
    const c = contactInput();
    if (!c)
      found.contact = form.newContact
        ? 'Enter the contact’s name and email.'
        : 'Choose a client or lead, or add a new contact.';
    if (form.newContact && (!form.name.trim() || !/^\S+@\S+\.\S+$/.test(form.email.trim())))
      found.contact = 'Enter the contact’s name and a valid email.';
    if (!form.typeId) found.typeId = 'Choose an appointment type.';
    if (!form.allDay && minutes <= 0) found.end = 'End time must be after the start.';
    if (!form.staffUserIds.length) found.staff = 'Choose a staff member.';
    if (form.repeat !== 'NONE' && form.ends === 'UNTIL') {
      if (!form.until) found.until = 'Choose the date the series ends.';
      else if (form.until < form.date)
        found.until = 'The end date is before the first appointment.';
    }
    if (!record && sendIntake && !intakeFormId)
      found.intakeForm = 'Choose the intake form to send.';
    if (!found.contact && !found.typeId) {
      const result = ScheduleAppointmentRequest.safeParse({ idempotencyKey: key, ...fields() });
      if (!result.success) {
        for (const issue of result.error.issues) {
          const f = String(issue.path[0] ?? 'form');
          found[f] ??= issue.message;
        }
      }
    }
    setErrors(found);
    return Object.keys(found).length === 0;
  };

  const schedule = useApiMutation(
    (body: Parameters<typeof api.scheduling.schedule>[0]) => api.scheduling.schedule(body),
    { invalidate: SCHEDULING },
  );
  const update = useApiMutation(
    (body: Parameters<typeof api.scheduling.updateDetails>[1]) =>
      api.scheduling.updateDetails(record?.id ?? '', body),
    { invalidate: SCHEDULING },
  );
  const draft = useApiMutation(
    (body: Parameters<typeof api.scheduling.createDraft>[0]) =>
      draftId ? api.scheduling.saveDraft(draftId, body) : api.scheduling.createDraft(body),
    { invalidate: SCHEDULING },
  );
  const busy = schedule.isPending || update.isPending || draft.isPending;
  const failure = schedule.error ?? update.error ?? draft.error;
  // Review 2 (A2): an item another appointment holds then, named; it can't be booked anyway.
  const heldItems = equipmentClashes(failure);
  // Review 2 (W10): Book Anyway only when the member may override this conflict; a hard one (the
  // client already booked then, a room) says so in its own words and offers no way around it.
  const clash = conflictOf(schedule.error);
  const conflict = clash?.canOverride === true && heldItems.length === 0;
  const hardClash = clash !== null && !clash.canOverride && heldItems.length === 0;

  const submit = () => {
    if (linkPending) return;
    if (!check()) return;
    const c = contactInput();
    if (!c) return;
    const usedTemplateIds = [
      form.confirmationMessage.trim() ? confirmationTemplate?.templateId : undefined,
      form.clientInstructions.trim() ? textTemplates.instructions : undefined,
      ...(['EMAIL', 'SMS', 'PORTAL'] as const).map((ch) =>
        form.reminders[ch].on && form.reminders[ch].note.trim() ? textTemplates[ch] : undefined,
      ),
    ].filter((id, i, all): id is string => !!id && all.indexOf(id) === i);
    const body = {
      ...fields(),
      contact: c,
      ...(usedTemplateIds.length > 0 ? { usedTemplateIds } : {}),
      ...(record && changeMessage.trim()
        ? {
            changeMessage: changeMessage.trim(),
            ...(changeTemplate ? { changeTemplateId: changeTemplate.templateId } : {}),
          }
        : {}),
    };
    if (record) {
      // Review 2 (R2): the repeat itself changes on this appointment alone; with another scope
      // the change keeps the series' repeat as it is.
      // mutateAsync, not mutate(..., { onSuccess }): saving bumps the version, the edit page remounts
      // this form (key=version), and TanStack drops per-call callbacks of an unmounted component (R3).
      const { recurrence: _repeat, ...rest } = body;
      update
        .mutateAsync(
          record.seriesId && scope !== 'THIS'
            ? { version: record.version, ...rest, scope }
            : { version: record.version, ...body },
        )
        .then((r) => {
          forgetKept();
          if (embedded) embedded.onDone(r.id);
          else router.push(`/calendar/${r.id}`);
        })
        .catch(() => {});
    } else {
      schedule
        .mutateAsync({
          idempotencyKey: key,
          ...body,
          // Review 2 (row 9): the form to send, or none (null) when unchecked.
          related: { ...body.related, intakeFormId: sendIntake ? intakeFormId : null },
          ...(taxPlanId ? { taxPlanId } : {}),
          // Review 2 (Save as Draft): the draft goes with the booking.
          ...(draftId ? { draftId } : {}),
          ...(conflict && override.trim()
            ? { overrideConflicts: { reason: override.trim() } }
            : {}),
        })
        .then((r) => {
          forgetKept();
          if (embedded) embedded.onDone(r.id);
          // Advisory A-11: booked from a workspace (its `from`), back there, as Cancel goes:
          // Business Advisory's client Meetings tab lists the new meeting.
          else router.push(cancelHref ?? `/calendar/${r.id}`);
        })
        .catch(() => {});
    }
  };
  const saveDraft = () => {
    const { contact, ...rest } = fields();
    draft.mutate(
      { ...rest, ...(contact ? { contact } : {}), ...(form.typeId ? {} : { typeId: undefined }) },
      {
        onSuccess: (d) => {
          setDraftId(d.id);
          setNote(
            'Draft saved. Nothing is booked or sent until you schedule it. It is listed under Your saved drafts on Schedule Appointment.',
          );
        },
      },
    );
  };

  // "Use a Template" fills the appointment's fields from the form as it is now, never from the
  // saved appointment: an edit may have moved it. What is not known yet stays as [Field].
  const templateValues: Record<string, string> = {
    'Appointment Date': form.date
      ? new Date(`${form.date}T12:00:00Z`).toLocaleDateString('en-US', {
          timeZone: 'UTC',
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        })
      : '',
    'Appointment Time': form.allDay || !form.start ? '' : clockLabel(form.start),
    'Appointment Type': type?.name ?? '',
    'Service Name': o.services.find((s) => s.id === form.serviceId)?.name ?? '',
    'Appointment Location/Link':
      form.method === 'VIDEO'
        ? generating
          ? ''
          : form.videoUrl.trim()
        : form.details.trim() ||
          (form.method === 'IN_PERSON'
            ? (o.offices?.find((x) => x.id === form.officeId)?.name ?? '')
            : ''),
  };
  // A reminder goes out later, for every visit of a repeat: what the appointment has stays a field
  // in its note and is filled when the reminder is sent, so a moved visit never names its old time.
  const reminderValues = Object.fromEntries(
    Object.entries(templateValues).map(([field, value]) => [
      field,
      value || (generating && field === 'Appointment Location/Link') ? `[${field}]` : '',
    ]),
  );
  // One text shown on every visit of a repeat: its own date and time are left for staff to replace.
  const instructionValues =
    form.repeat === 'NONE'
      ? templateValues
      : { ...templateValues, 'Appointment Date': '', 'Appointment Time': '' };
  const typeName = type?.name ?? '—';
  const staffNames = o.staff.filter((s) => form.staffUserIds.includes(s.userId)).map((s) => s.name);
  const office = o.offices?.find((x) => x.id === form.officeId)?.name;
  const room = o.rooms?.find((x) => x.id === form.roomId)?.name;
  const equipmentNames = items.filter((i) => equipmentIds.includes(i.value)).map((i) => i.label);
  const dateLabel = new Date(`${form.date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeLabel = (t: string) => (t ? clockLabel(t) : t);
  // Advisory B20 (Octavia, Oct 25): the Color comes from the appointment type, read-only; an
  // appointment saved earlier with its own colour keeps showing it.
  const toneName = (value: string) => TONE_NAMES[colourTone(value) ?? 'grey'];
  const ownColor = !!form.color && form.color.toLowerCase() !== (type?.color ?? '').toLowerCase();
  // The field shows the colour's name; its title says where it comes from.
  const colorText = ownColor
    ? `${toneName(form.color)} (kept)`
    : type?.color
      ? toneName(type.color)
      : type
        ? 'Default'
        : 'Choose a type';
  const colorWhy = ownColor
    ? 'This appointment kept the colour it was saved with. New appointments take their type’s.'
    : type
      ? `From the appointment type ${type.name} (Appointments > Types).`
      : 'The appointment type sets the color (Appointments > Types).';
  const dotTone = colourTone(form.color || type?.color);
  const contactName = form.newContact ? form.name || '—' : (form.contact?.name ?? '—');
  const zoneShort = TIME_ZONES.find(([z]) => z === form.timezone)?.[1].match(/\(([A-Z]+)\)$/)?.[1];
  const duration = form.allDay
    ? 'All day'
    : minutes > 0
      ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} hour${minutes >= 120 ? 's' : ''} ` : ''}${minutes % 60 ? `${minutes % 60} min` : ''}`.trim()
      : '—';
  const onReminders = (['EMAIL', 'SMS', 'PORTAL'] as const).filter(
    (c) => form.reminders[c].on && (c !== 'SMS' || smsOk),
  );
  const firstReminder = onReminders[0] ? form.reminders[onReminders[0]] : null;
  const sameTiming = onReminders.every(
    (c) =>
      form.reminders[c].amount === firstReminder?.amount &&
      form.reminders[c].unit === firstReminder.unit,
  );
  const remindersLabel = form.moreReminders.length
    ? `${onReminders.length + form.moreReminders.length} reminders`
    : onReminders.length
      ? `${onReminders.map((c) => (c === 'EMAIL' ? 'Email' : c === 'SMS' ? 'SMS' : 'Portal')).join(', ')}${
          firstReminder && sameTiming
            ? ` (${firstReminder.amount} ${(UNITS.find(([u]) => u === firstReminder.unit)?.[1] ?? '').replace(/s before$/, firstReminder.amount === 1 ? ' before' : 's before')})`
            : ''
        }`
      : 'None';
  const grid = 'grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2';

  return (
    <form
      noValidate
      aria-label={record ? 'Edit appointment' : 'Schedule appointment'}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-[1fr_22rem]"
    >
      <div className="flex min-w-0 flex-col gap-4">
        {header}
        <Section
          id="client-information"
          title="Client Information"
          icon={User}
          testId="client-information"
          action={
            form.contact?.kind === 'CLIENT' && form.contact.id && !form.newContact ? (
              <Link
                href={`/clients/${form.contact.id}`}
                className="text-sm font-semibold text-link hover:underline"
              >
                View Client Profile
              </Link>
            ) : null
          }
        >
          {form.newContact ? (
            <div className={grid}>
              <Input
                label="Name *"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                maxLength={120}
              />
              <Segmented
                label="Client Type"
                options={[
                  ['INDIVIDUAL', 'Individual'],
                  ['BUSINESS', 'Business'],
                ]}
                value={form.clientType}
                onChange={(v) => set('clientType', v)}
              />
              <Input
                label="Phone"
                type="tel"
                placeholder="(000) 000-0000"
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
              />
              <Input
                label="Email *"
                type="email"
                placeholder="client@email.com"
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
              />
              {form.clientType === 'BUSINESS' ? (
                <Input
                  label="Business Name"
                  value={form.businessName}
                  onChange={(e) => set('businessName', e.target.value)}
                />
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-3 md:col-span-2">
                <Button variant="outline" disabled={saveClient.isPending} onClick={onSaveClient}>
                  {saveClient.isPending ? 'Saving…' : 'Save Client'}
                </Button>
                <span className="text-xs text-muted">
                  Adds them to your clients and chooses them here. The rest of the form stays.
                </span>
              </div>
            </div>
          ) : (
            <div className={grid}>
              <div className="relative flex min-w-0 flex-col gap-1">
                <Input
                  label="Client / Lead *"
                  placeholder="Search by name, email, phone, or ID..."
                  value={form.contact ? form.contact.name : search}
                  autoComplete="off"
                  className="pr-9 pl-9"
                  onChange={(e) => {
                    set('contact', null);
                    setSearch(e.target.value);
                  }}
                />
                <MagnifyingGlass
                  aria-hidden
                  weight="bold"
                  className="pointer-events-none absolute bottom-3.5 left-3 size-4 text-muted"
                />
                <CaretDown
                  aria-hidden
                  weight="bold"
                  className="pointer-events-none absolute right-3 bottom-3.5 size-4 text-muted"
                />
                {!form.contact && search.trim().length >= 2 ? (
                  <ul
                    data-testid="contact-results"
                    className="absolute top-full right-0 left-0 z-20 mt-1 max-h-60 overflow-y-auto rounded-card border border-border bg-surface p-1 shadow-card"
                  >
                    {contacts.isPending ? (
                      <li className="p-2 text-sm text-muted">Searching…</li>
                    ) : (contacts.data ?? []).length ? (
                      (contacts.data ?? []).map((c) => (
                        <li key={`${c.kind}-${c.id}`}>
                          <button
                            type="button"
                            onClick={() => chooseContact(c)}
                            className="flex w-full flex-col items-start rounded-control px-2 py-1.5 text-left text-sm hover:bg-canvas"
                          >
                            <span className="font-semibold text-heading">{c.name}</span>
                            <span className="text-xs text-muted">
                              {c.kind === 'LEAD' ? 'Lead' : 'Client'} · {c.email ?? c.phone ?? ''}
                            </span>
                          </button>
                        </li>
                      ))
                    ) : (
                      <li className="p-2 text-sm text-muted">
                        No match. Add a new contact instead.
                      </li>
                    )}
                  </ul>
                ) : null}
              </div>
              <Segmented
                label="Client Type"
                options={[
                  ['INDIVIDUAL', 'Individual'],
                  ['BUSINESS', 'Business'],
                ]}
                value={form.contact?.clientType ?? 'INDIVIDUAL'}
                onChange={() => undefined}
              />
              <Input
                label="Phone"
                disabled
                readOnly
                value={form.contact?.phone ?? ''}
                placeholder="(000) 000-0000"
              />
              <Input
                label="Email"
                disabled
                readOnly
                value={form.contact?.email ?? ''}
                placeholder="client@email.com"
              />
            </div>
          )}
          {errors.contact ? <p className="text-xs text-danger">{errors.contact}</p> : null}
          {!form.newContact ? (
            <AttendeePicker
              clientId={linkClientId}
              value={form.attendees}
              onChange={(next) => set('attendees', next)}
            />
          ) : null}
          {saveClient.error ? (
            <p role="alert" className="text-xs text-danger" data-testid="save-client-error">
              {errorMessage(saveClient.error, {
                DUPLICATE_EMAIL:
                  'Another client already has this email. Search for them instead, or use another email.',
                FORBIDDEN: 'You cannot add clients. Book them as a contact instead.',
              })}
            </p>
          ) : clientNote ? (
            <p
              role="status"
              className={`text-xs ${form.newContact ? 'text-danger' : 'text-success'}`}
              data-testid="save-client-note"
            >
              {clientNote}
            </p>
          ) : null}
          {!record ? (
            <Button
              variant="ghost"
              className="self-start"
              onClick={() => {
                setForm((f) => ({ ...f, newContact: !f.newContact, contact: null }));
                setSearch('');
                setClientNote('');
                saveClient.reset();
              }}
            >
              {form.newContact ? 'Search clients and leads instead' : 'Add a new contact'}
            </Button>
          ) : null}
        </Section>

        <Section title="Appointment Details" icon={CalendarBlank} testId="appointment-details">
          <div className={grid}>
            <Select
              label="Appointment Type *"
              options={[
                { value: '', label: 'Select appointment type...' },
                ...o.types.map((t) => ({ value: t.id, label: t.name })),
              ]}
              value={form.typeId}
              error={errors.typeId}
              onChange={(e) => chooseType(e.target.value)}
            />
            <Select
              label="Related Service"
              options={[
                { value: '', label: 'Select service (optional)' },
                ...o.services.map((s) => ({ value: s.id, label: s.name })),
              ]}
              value={form.serviceId}
              onChange={(e) => set('serviceId', e.target.value)}
            />
          </div>
          {/* Advisory B19 (Octavia, Oct 25): a missing type is made in a new tab, so this draft is
              kept; Check again reads the types once more and chooses the one just made. */}
          <p
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
            data-testid="create-type"
          >
            {role === 'OWNER' || role === 'ADMIN' ? (
              <a
                href="/calendar/types"
                target="_blank"
                rel="noopener"
                className="font-medium text-link underline"
                onClick={() => {
                  typesBeforeRef.current = new Set(o.types.map((t) => t.id));
                }}
              >
                Create Appointment Type (new tab)
              </a>
            ) : (
              <span className="text-muted">
                An Owner or Admin creates appointment types (Appointments &gt; Types).
              </span>
            )}
            <button
              type="button"
              className="font-medium text-link underline"
              onClick={() => void checkTypes()}
            >
              Check again for new types
            </button>
          </p>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-4">
            <Input
              label="Date *"
              type="date"
              value={form.date}
              onChange={(e) => set('date', e.target.value)}
            />
            <Select
              label="Start Time *"
              disabled={form.allDay}
              options={timesWith(form.start)}
              value={form.start}
              onChange={(e) => moveStart(e.target.value)}
            />
            <Select
              label="End Time *"
              disabled={form.allDay}
              options={timesWith(form.end)}
              value={form.end}
              error={errors.end}
              onChange={(e) => set('end', e.target.value)}
            />
            <Input
              label="Duration"
              disabled
              readOnly
              value={
                form.allDay
                  ? 'All day'
                  : minutes > 0
                    ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} hour${minutes >= 120 ? 's' : ''} ` : ''}${minutes % 60 ? `${minutes % 60} min` : ''}`.trim()
                    : '—'
              }
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[1fr_1.4fr]">
            <Select
              label="Time Zone"
              options={(TIME_ZONES.some(([z]) => z === form.timezone)
                ? TIME_ZONES
                : [[form.timezone, form.timezone] as [string, string], ...TIME_ZONES]
              ).map(([value, label]) => ({ value, label }))}
              value={form.timezone}
              onChange={(e) => set('timezone', e.target.value)}
            />
            <Segmented
              label="Location Type *"
              options={(Object.entries(METHOD_LABELS) as [MeetingMethod, string][]).map(
                ([v, l]) => [v, v === 'IN_PERSON' ? 'In Person' : l],
              )}
              value={form.method}
              onChange={(v) => set('method', v)}
              {...(type?.methods.length ? { offered: type.methods } : {})}
            />
          </div>
          {type?.methods.length ? (
            <p className="-mt-2 text-xs text-muted" data-testid="type-methods">
              {type.name} offers {type.methods.map((m) => METHOD_LABELS[m]).join(', ')}.
            </p>
          ) : null}
          {/* Office / Branch and Room, used by In Person and greyed out for the others; then the
              Video Meeting Link on its own full-width row (Octavia's A6: the toggle aligned with
              its label, the link field full width with Copy). */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
            <Select
              label="Office / Branch"
              disabled={form.method !== 'IN_PERSON'}
              options={[
                { value: '', label: 'Select office' },
                ...(o.offices ?? []).map((x) => ({ value: x.id, label: x.name })),
              ]}
              value={form.officeId}
              onChange={(e) => setForm((f) => ({ ...f, officeId: e.target.value, roomId: '' }))}
            />
            <Select
              label="Room (optional)"
              disabled={form.method !== 'IN_PERSON'}
              options={[
                { value: '', label: 'No room' },
                ...rooms.map((x) => {
                  const isOccupied =
                    roomConflicts.data?.includes(x.id) && x.id !== record?.place.room?.id;
                  return {
                    value: x.id,
                    label: isOccupied ? `${x.name} (occupied / unavailable)` : x.name,
                    disabled: isOccupied,
                  };
                }),
              ]}
              value={effectiveRoomId}
              onChange={(e) => set('roomId', e.target.value)}
            />
          </div>
          {/* Review 2 (A2): the equipment it books, up to five; an item goes to one appointment at
              a time. */}
          <div data-testid="equipment-pick">
            <MultiPick
              chips="tags"
              label="Equipment (optional)"
              placeholder="Choose equipment"
              emptyText="No equipment for this place. Owners and admins add it in Settings > Appointment Settings."
              options={items}
              value={equipmentIds}
              error={errors.equipmentIds}
              onChange={(v) => set('equipmentIds', v)}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1" data-testid="video-link">
            <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span className="flex items-center gap-1 text-sm font-medium text-text">
                Video Meeting Link
                <Info aria-hidden weight="fill" className="size-4 text-action" />
              </span>
              <span className="flex items-center gap-2 text-sm text-text">
                <Toggle
                  label="Generate Zoom Link"
                  checked={generating}
                  disabled={form.method !== 'VIDEO' || !o.videoProvider || linkMissing}
                  onChange={(on) => set('generateVideoLink', on)}
                />
                Generate Zoom Link
              </span>
            </span>
            <div className="flex min-w-0 items-stretch gap-2">
              {/* The kit Input does not grow in a row: this box takes the row's width. */}
              <div className="min-w-0 flex-1">
                <Input
                  label="Video Meeting Link"
                  hideLabel
                  placeholder={generating ? 'Made when you schedule' : 'https://'}
                  disabled={form.method !== 'VIDEO' || generating}
                  value={generating ? '' : form.videoUrl}
                  error={errors.videoUrl}
                  onChange={(e) => set('videoUrl', e.target.value)}
                />
              </div>
              <button
                type="button"
                aria-label="Copy the video link"
                title={copied ? 'Copied' : 'Copy'}
                disabled={!form.videoUrl.trim() || generating}
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(form.videoUrl.trim())
                    .then(() => setCopied(true))
                }
                className="flex w-10 shrink-0 items-center justify-center rounded-control border border-border text-action hover:bg-canvas disabled:text-muted"
              >
                <Copy aria-hidden weight="bold" className="size-4" />
              </button>
            </div>
            {form.method === 'VIDEO' && (!o.videoProvider || linkMissing) ? (
              <VideoNotice
                connected={!!o.videoProvider}
                staffName={o.staff.find((s) => s.userId === linkFor)?.name ?? 'The staff member'}
                canConnect={role === 'OWNER' || role === 'ADMIN'}
                canAddLink={role === 'OWNER' || role === 'ADMIN' || linkFor === me.user.id}
                onRecheck={() =>
                  void queryClient.invalidateQueries({ queryKey: [...SCHEDULING, 'options'] })
                }
              />
            ) : null}
          </div>
          {form.method === 'OTHER' ? (
            <div
              className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2"
              data-testid="other-video"
            >
              <Input
                label="Video platform"
                maxLength={60}
                placeholder="Teams, Google Meet…"
                hint="Blank uses the appointment type's platform."
                value={form.otherVideoPlatform}
                onChange={(e) => set('otherVideoPlatform', e.target.value)}
              />
              <Input
                label="Meeting link or details"
                value={form.details}
                onChange={(e) => set('details', e.target.value)}
              />
            </div>
          ) : null}
          {form.method === 'PHONE' ? (
            <Input
              label="Phone number to call"
              value={form.details}
              onChange={(e) => set('details', e.target.value)}
            />
          ) : null}
        </Section>

        <Section title="Staff & Status" icon={UsersThree} testId="staff-status">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[1.8fr_1.3fr_1.2fr_auto] md:items-end">
            <MultiPick
              chips="people"
              label="Assigned Staff *"
              placeholder="Choose staff"
              options={o.staff.map((s) => ({ value: s.userId, label: s.name }))}
              value={form.staffUserIds}
              error={errors.staff}
              onChange={(v) => {
                set('staffUserIds', v);
                if (v[0]) setPanelStaff(v[0]);
              }}
            />
            <div className="relative">
              <Select
                label="Appointment Status *"
                className="pl-8"
                options={[
                  { value: 'CONFIRMED', label: 'Confirmed' },
                  { value: 'PENDING', label: 'Pending' },
                ]}
                value={form.status}
                onChange={(e) => set('status', e.target.value as Form['status'])}
              />
              <span
                aria-hidden
                className={`pointer-events-none absolute bottom-4 left-3 size-3 rounded-full ${form.status === 'CONFIRMED' ? 'bg-success' : 'bg-gold'}`}
              />
            </div>
            <div className="relative">
              <Input
                label="Color (from type)"
                className="pl-8"
                value={colorText}
                readOnly
                title={colorWhy}
                data-testid="appointment-color"
              />
              {/* The appointment's own colour (an older one), else the type's, in its tone. */}
              <span
                aria-hidden
                className={`pointer-events-none absolute bottom-4 left-3 size-3 rounded-full ${TONE_DOTS[dotTone ?? 'blue']}`}
              />
            </div>
            <Checkbox
              label="All Day"
              checked={form.allDay}
              onChange={(e) => set('allDay', e.target.checked)}
              className="text-sm"
            />
          </div>
        </Section>

        <Section title="Notes & Instructions" icon={NotePencil}>
          <div className={grid}>
            <Textarea
              label="Internal Notes (not visible to client)"
              placeholder="Add internal notes..."
              rows={3}
              maxLength={2000}
              value={form.internalNotes}
              onChange={(e) => set('internalNotes', e.target.value)}
            />
            <Textarea
              label="Client Instructions (visible to client)"
              placeholder="Add appointment instructions for the client..."
              rows={3}
              maxLength={2000}
              hint={form.attendees.length > 0 ? 'The other attendees see these too.' : undefined}
              value={form.clientInstructions}
              onChange={(e) => {
                set('clientInstructions', e.target.value);
                setTextTemplates((t) => ({ ...t, instructions: undefined }));
              }}
            />
          </div>
          {/* Templates M14: a meeting's agenda or preparation from the firm's Appointment templates. */}
          <div className="flex flex-wrap items-center gap-2">
            <TemplatePicker
              kind="APPOINTMENT"
              target="Client Instructions"
              channel="Client instructions, shown to the client where you choose below"
              maxLength={2000}
              context={linkClientId ? { clientId: linkClientId } : {}}
              // A1: everyone who attends sees them, so one client's own details are never filled in.
              team={form.attendees.length > 0 ? 'The client and the other attendees' : undefined}
              values={instructionValues}
              suggest={isAgendaWords}
              onPick={(t) => {
                set('clientInstructions', t.text.slice(0, 2000));
                setTextTemplates((all) => ({ ...all, instructions: t.templateId }));
              }}
            />
          </div>
          {/* Review 2 (B9): each channel on its own; internal notes never show to the client. */}
          <fieldset className="flex flex-wrap items-center gap-x-4" data-testid="instructions-in">
            <legend className="mb-1 text-sm font-medium text-text">
              Show client instructions in
            </legend>
            {(
              [
                ['email', 'Email'],
                ['portal', 'Portal'],
                ['sms', 'Text (when the client gets texts)'],
              ] as const
            ).map(([k, label]) => (
              <Checkbox
                key={k}
                label={label}
                checked={form.instructionsIn[k]}
                onChange={(e) => {
                  instructionsTouchedRef.current = true;
                  set('instructionsIn', { ...form.instructionsIn, [k]: e.target.checked });
                }}
                className="min-h-8 text-sm"
              />
            ))}
          </fieldset>
          {/* Review 2 (B7): the scheduled/confirmation notice's own words. */}
          <Textarea
            label="Confirmation message (optional)"
            placeholder="Blank uses the appointment type's message, else the standard wording."
            rows={2}
            maxLength={2000}
            value={form.confirmationMessage}
            onChange={(e) => {
              set('confirmationMessage', e.target.value);
              setConfirmationTemplate(null);
            }}
          />
          {/* R3-R01: the firm's Appointment templates, filled from this client and appointment. */}
          <div className="flex flex-wrap items-center gap-2">
            <TemplatePicker
              kind="APPOINTMENT"
              target="Confirmation message"
              channel="Confirmation message, in the appointment confirmation the client receives"
              maxLength={2000}
              context={linkClientId ? { clientId: linkClientId } : {}}
              values={templateValues}
              onPick={(t) => {
                set('confirmationMessage', t.text.slice(0, 2000));
                setConfirmationTemplate(t);
              }}
            />
            {confirmationTemplate && (
              <span className="text-xs text-muted" data-testid="confirmation-template-note">
                From “{confirmationTemplate.name}”. Edit it here; the template is not changed.
              </span>
            )}
          </div>
          {record ? (
            // Templates M03: the words for the client's notice of this change.
            <div className="flex flex-col gap-1" data-testid="change-message">
              <Textarea
                label="Message about this change (optional)"
                // R2, A1: the words name this appointment and its client, so only they get them.
                hint={`Added to the email the client gets when the time or place changes. It is not kept on the appointment.${
                  form.attendees.length > 0 ? ' Other attendees get the standard wording.' : ''
                }${scope === 'THIS' ? '' : ' The other occurrences get the standard wording.'}`}
                rows={2}
                maxLength={500}
                value={changeMessage}
                onChange={(e) => {
                  setChangeMessage(e.target.value);
                  setChangeTemplate(null);
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <TemplatePicker
                  kind="APPOINTMENT"
                  target="Message about this change"
                  channel="Message about this change, in the email the client receives"
                  maxLength={500}
                  context={linkClientId ? { clientId: linkClientId } : {}}
                  values={templateValues}
                  suggest={isChangeWords}
                  onPick={(t) => {
                    setChangeMessage(t.text.slice(0, 500));
                    setChangeTemplate(t);
                  }}
                />
                {changeTemplate && (
                  <span className="text-xs text-muted" data-testid="change-template-note">
                    From “{changeTemplate.name}”. Edit it here; the template is not changed.
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </Section>

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.1fr_1.3fr_0.75fr]">
          <Section
            small
            title="Related Items"
            note="(Optional)"
            icon={ClipboardText}
            testId="related-items"
          >
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div className="col-span-2">
                <Select
                  label="Link to Tax Return"
                  data-testid="link-tax-return"
                  disabled={!linkClientId}
                  value={linkedReturn}
                  onChange={(e) => setLinkReturn(e.target.value)}
                  options={[
                    {
                      value: '',
                      label: !linkClientId
                        ? 'Choose the client first'
                        : clientReturns.isPending
                          ? 'Loading tax returns…'
                          : clientReturns.isError
                            ? 'Tax returns aren’t available right now'
                            : linkable.length
                              ? 'No tax return'
                              : 'This client has no tax return yet',
                    },
                    ...(savedReturn ? [{ value: savedReturn.id, label: savedReturn.name }] : []),
                    ...linkable.map((r) => ({
                      value: r.id,
                      label: `${r.taxYear}${r.quarter ? ` Q${r.quarter}` : ''} ${r.formType ?? 'Tax'} Return`,
                    })),
                  ]}
                />
              </div>
              {returnLinkPending ? (
                <p role="status" className="col-span-2 text-xs text-muted">
                  Loading the linked tax return…
                </p>
              ) : linkReturn && linkClientId && !linkedReturn && clientReturns.isError ? (
                <p role="alert" className="col-span-2 text-xs text-danger">
                  The linked tax return couldn&apos;t be loaded, so it won&apos;t be saved with this
                  appointment.{' '}
                  <button
                    type="button"
                    className="text-link hover:underline"
                    onClick={() => void clientReturns.refetch()}
                  >
                    Try again
                  </button>
                </p>
              ) : null}
              {/* Invoices Review 3 R06: the invoice this appointment follows up, as a link. */}
              {linkedInvoice ? (
                <p
                  data-testid="linked-invoice"
                  className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text"
                >
                  <span>
                    Invoice:{' '}
                    <Link
                      href={`/invoices/${linkedInvoice.id}`}
                      target="_blank"
                      rel="noopener"
                      className="font-semibold text-link hover:underline"
                    >
                      {linkedInvoice.number}
                    </Link>
                  </span>
                  <button
                    type="button"
                    className="text-link hover:underline"
                    aria-label={`Remove the link to invoice ${linkedInvoice.number}`}
                    onClick={() => setLinkInvoice('')}
                  >
                    Remove
                  </button>
                </p>
              ) : invoiceLinkPending ? (
                <p role="status" className="col-span-2 text-xs text-muted">
                  Loading the linked invoice…
                </p>
              ) : linkInvoice && invoiceLink.isError ? (
                <p role="alert" className="col-span-2 text-xs text-danger">
                  The invoice this follow-up was opened from can&apos;t be linked: it is not
                  available to you.
                </p>
              ) : null}
              {/* Review 2 (row 9): Link to Task, Bookkeeping Client and Require Documents are
                  not built yet, so they are not shown (her answer is pending). */}
              {record ? (
                record.related.intakeForm ? (
                  <p data-testid="intake-sent" className="col-span-2 text-xs text-muted">
                    Intake form: {record.related.intakeForm.name} (
                    {record.related.intakeForm.completed ? 'Completed' : 'Sent'})
                  </p>
                ) : null
              ) : (
                <div data-testid="send-intake" className="col-span-2 flex flex-col gap-1">
                  <Checkbox
                    label="Send Intake Form Before Appointment"
                    checked={sendIntake}
                    disabled={!linkClientId || o.intakeForms.length === 0}
                    onChange={(e) => setIntakeOn(e.target.checked)}
                    className="min-h-8 text-xs"
                  />
                  {sendIntake ? (
                    <Select
                      label="Intake form"
                      data-testid="intake-form"
                      value={intakeFormId}
                      error={errors.intakeForm}
                      onChange={(e) => setIntakePick(e.target.value)}
                      options={[
                        { value: '', label: 'Choose a form' },
                        ...o.intakeForms.map((f) => ({
                          value: f.id,
                          label: `${f.name} (${o.services.find((x) => x.id === f.serviceId)?.name ?? 'Other'})`,
                        })),
                      ]}
                    />
                  ) : null}
                  <p className="text-xs text-muted">
                    {linkClientId
                      ? "Sent to the client's portal when you schedule. The Related Service's default form comes first, then the appointment type's."
                      : 'Choose a client first: the form goes to their portal.'}
                  </p>
                </div>
              )}
            </div>
          </Section>

          <Section small title="Client Reminders" icon={Bell} testId="client-reminders">
            {(
              [
                ['EMAIL', 'Email Reminder', true],
                ['SMS', 'SMS Reminder', smsOk],
                ['PORTAL', 'Portal Notification', o.portalEnabled],
              ] as [ReminderChannel, string, boolean][]
            ).map(([ch, label, ok]) => (
              <div key={ch} className="grid grid-cols-[1fr_3.25rem_7rem] items-center gap-x-1.5">
                <Checkbox
                  label={label}
                  disabled={!ok}
                  // A channel that can't be used (A-X07: the client's texts stopped) sends nothing.
                  checked={form.reminders[ch].on && ok}
                  onChange={(e) =>
                    setReminders({
                      ...form.reminders,
                      [ch]: { ...form.reminders[ch], on: e.target.checked },
                    })
                  }
                  className="min-h-8 text-xs"
                />
                <Select
                  label={`${label} amount`}
                  className="py-1! pr-7! pl-2! text-sm!"
                  hideLabel
                  disabled={!ok || !form.reminders[ch].on}
                  // A type's reminder may be any amount (30 minutes, 5 days): it stays a choice.
                  options={[...new Set([1, 2, 3, 4, 6, 12, 24, 48, form.reminders[ch].amount])]
                    .sort((a, b) => a - b)
                    .map((n) => ({ value: String(n), label: String(n) }))}
                  value={String(form.reminders[ch].amount)}
                  onChange={(e) =>
                    setReminders({
                      ...form.reminders,
                      [ch]: { ...form.reminders[ch], amount: Number(e.target.value) },
                    })
                  }
                />
                <Select
                  label={`${label} unit`}
                  className="py-1! pr-7! pl-2! text-sm!"
                  hideLabel
                  disabled={!ok || !form.reminders[ch].on}
                  options={(form.reminders[ch].unit === 'MINUTES'
                    ? [['MINUTES', 'minutes before'] as [ReminderUnit, string], ...UNITS]
                    : UNITS
                  ).map(([value, l]) => ({ value, label: l }))}
                  value={form.reminders[ch].unit}
                  onChange={(e) =>
                    setReminders({
                      ...form.reminders,
                      [ch]: { ...form.reminders[ch], unit: e.target.value as ReminderUnit },
                    })
                  }
                />
                {ch === 'SMS' && textsStopped && o.smsEnabled ? (
                  <p className="col-span-3 text-xs text-warning" data-testid="sms-stopped">
                    No text reminder: they stopped texts (a STOP reply or an unsubscribe).
                  </p>
                ) : null}
                {ok && form.reminders[ch].on ? (
                  <Input
                    label={`${label} note`}
                    hideLabel
                    placeholder="Note for this reminder (blank: the standard reminder)"
                    maxLength={500}
                    className="col-span-3 py-1! text-sm!"
                    value={form.reminders[ch].note}
                    onChange={(e) => {
                      setReminders({
                        ...form.reminders,
                        [ch]: { ...form.reminders[ch], note: e.target.value },
                      });
                      setTextTemplates((t) => ({ ...t, [ch]: undefined }));
                    }}
                  />
                ) : null}
                {ok && form.reminders[ch].on ? (
                  // Templates M03: a reminder's note from the firm's Appointment templates.
                  <div className="col-span-3">
                    <TemplatePicker
                      kind="APPOINTMENT"
                      target={`${label} note`}
                      channel={`${label} reminder note, in the reminder the client receives`}
                      maxLength={500}
                      context={linkClientId ? { clientId: linkClientId } : {}}
                      values={reminderValues}
                      suggest={isReminderWords}
                      onPick={(t) => {
                        setReminders({
                          ...form.reminders,
                          [ch]: {
                            ...form.reminders[ch],
                            note: t.text.replace(/\s+/g, ' ').trim().slice(0, 500),
                          },
                        });
                        setTextTemplates((all) => ({ ...all, [ch]: t.templateId }));
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ))}
            {form.moreReminders.length ? (
              <ul
                className="flex flex-col gap-1"
                data-testid="more-reminders"
                aria-label="Additional reminders"
              >
                {form.moreReminders.map((r, i) => (
                  <li
                    key={r.key}
                    className="grid grid-cols-[1fr_3.25rem_7rem_auto] items-center gap-x-1.5"
                  >
                    <Select
                      label={`Additional reminder ${i + 1} channel`}
                      hideLabel
                      className="py-1! pr-7! pl-2! text-sm!"
                      options={[
                        { value: 'EMAIL', label: 'Email' },
                        ...(smsOk ? [{ value: 'SMS', label: 'SMS' }] : []),
                        ...(o.portalEnabled ? [{ value: 'PORTAL', label: 'Portal' }] : []),
                      ]}
                      value={r.channel}
                      onChange={(e) =>
                        setMoreReminders(
                          form.moreReminders.map((x) =>
                            x.key === r.key
                              ? { ...x, channel: e.target.value as ReminderChannel }
                              : x,
                          ),
                        )
                      }
                    />
                    <Select
                      label={`Additional reminder ${i + 1} amount`}
                      hideLabel
                      className="py-1! pr-7! pl-2! text-sm!"
                      options={[...new Set([1, 2, 3, 4, 6, 12, 24, 48, r.amount])]
                        .sort((a, b) => a - b)
                        .map((n) => ({ value: String(n), label: String(n) }))}
                      value={String(r.amount)}
                      onChange={(e) =>
                        setMoreReminders(
                          form.moreReminders.map((x) =>
                            x.key === r.key ? { ...x, amount: Number(e.target.value) } : x,
                          ),
                        )
                      }
                    />
                    <Select
                      label={`Additional reminder ${i + 1} unit`}
                      hideLabel
                      className="py-1! pr-7! pl-2! text-sm!"
                      options={(r.unit === 'MINUTES'
                        ? [['MINUTES', 'minutes before'] as [ReminderUnit, string], ...UNITS]
                        : UNITS
                      ).map(([value, l]) => ({ value, label: l }))}
                      value={r.unit}
                      onChange={(e) =>
                        setMoreReminders(
                          form.moreReminders.map((x) =>
                            x.key === r.key ? { ...x, unit: e.target.value as ReminderUnit } : x,
                          ),
                        )
                      }
                    />
                    <Input
                      label={`Additional reminder ${i + 1} note`}
                      hideLabel
                      placeholder="Note for this reminder (blank: the standard reminder)"
                      maxLength={500}
                      className="col-span-4 py-1! text-sm!"
                      value={r.note}
                      onChange={(e) =>
                        setMoreReminders(
                          form.moreReminders.map((x) =>
                            x.key === r.key ? { ...x, note: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Remove additional reminder ${i + 1}`}
                      className="min-h-8 px-1 text-xs font-semibold text-danger hover:underline"
                      onClick={() =>
                        setMoreReminders(form.moreReminders.filter((x) => x.key !== r.key))
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {3 + form.moreReminders.length < MAX_REMINDERS ? (
              <button
                type="button"
                className="w-fit text-xs font-semibold text-link hover:underline"
                onClick={() =>
                  setMoreReminders([
                    ...form.moreReminders,
                    { key: reminderKey(), channel: 'EMAIL', amount: 2, unit: 'HOURS', note: '' },
                  ])
                }
              >
                + Add Reminder
              </button>
            ) : null}
            {reminderNote ? (
              <p className="text-xs text-muted" data-testid="reminder-defaults-note">
                {reminderNote}
              </p>
            ) : null}
            <Checkbox
              label="Send Confirmation Message Immediately"
              checked={form.sendConfirmation}
              onChange={(e) => set('sendConfirmation', e.target.checked)}
              className="min-h-8 text-xs"
            />
          </Section>

          <Section small title="Recurrence" note="(Optional)" icon={Repeat} testId="recurrence">
            <Select
              label="Repeat"
              className="pr-8! pl-2! text-sm!"
              hideLabel
              options={[
                { value: 'NONE', label: 'Does not repeat' },
                { value: 'DAILY', label: 'Every day' },
                { value: 'WEEKLY', label: 'Every week' },
                { value: 'MONTHLY', label: 'Every month' },
              ]}
              value={form.repeat}
              onChange={(e) => set('repeat', e.target.value as Form['repeat'])}
            />
            {form.repeat === 'NONE' ? null : (
              <>
                {/* A-X07 (B22): every n days / weeks / months, the weekdays, and the end. */}
                <div className="grid grid-cols-2 gap-1.5">
                  <Select
                    label="Every"
                    className="pr-7! pl-2! text-sm!"
                    options={Array.from({ length: 12 }, (_, i) => i + 1).map((n) => ({
                      value: String(n),
                      label: `${n} ${REPEAT_UNIT[form.repeat as keyof typeof REPEAT_UNIT]}${n === 1 ? '' : 's'}`,
                    }))}
                    value={String(form.interval)}
                    onChange={(e) => set('interval', Number(e.target.value))}
                  />
                  <Select
                    label="Ends"
                    className="pr-7! pl-2! text-sm!"
                    options={[
                      { value: 'COUNT', label: 'After' },
                      { value: 'UNTIL', label: 'On date' },
                    ]}
                    value={form.ends}
                    onChange={(e) => set('ends', e.target.value as Form['ends'])}
                  />
                </div>
                {form.repeat === 'WEEKLY' ? (
                  <fieldset className="flex flex-col gap-1" data-testid="repeat-weekdays">
                    <legend className="text-xs font-semibold text-heading">
                      On (none: the first appointment&rsquo;s day)
                    </legend>
                    <div className="flex flex-wrap gap-x-2">
                      {WEEKDAY_SHORT.map((day, i) => (
                        <Checkbox
                          key={day}
                          label={day}
                          className="min-h-8 text-xs"
                          checked={form.weekdays.includes(i)}
                          onChange={(e) =>
                            set(
                              'weekdays',
                              e.target.checked
                                ? [...form.weekdays, i]
                                : form.weekdays.filter((d) => d !== i),
                            )
                          }
                        />
                      ))}
                    </div>
                  </fieldset>
                ) : null}
                {form.ends === 'COUNT' ? (
                  <Select
                    label="Occurrences"
                    options={[...new Set([2, 3, 4, 6, 8, 12, 26, 52, form.count])]
                      .sort((a, b) => a - b)
                      .map((n) => ({
                        value: String(n),
                        label: `${n} times`,
                      }))}
                    value={String(form.count)}
                    onChange={(e) => set('count', Number(e.target.value))}
                  />
                ) : (
                  <Input
                    label="End date"
                    type="date"
                    min={form.date}
                    value={form.until}
                    onChange={(e) => set('until', e.target.value)}
                    error={errors.until}
                  />
                )}
              </>
            )}
          </Section>
        </div>

        {restored ? (
          <div data-testid="form-restored" className="flex flex-wrap items-center gap-3">
            <Callout icon={Info} tone="blue" surface="info" size="compact">
              Your unsaved entries were kept while you were away.
            </Callout>
            <button
              type="button"
              className="text-sm font-semibold text-link hover:underline"
              onClick={() => {
                forgetKept();
                setForm(start);
                setRestored(false);
              }}
            >
              Discard them
            </button>
          </div>
        ) : null}
        {failure ? (
          <div role="alert" data-testid="schedule-error" className="flex flex-col gap-2">
            <Callout icon={Info} tone="amber" surface="warning" size="compact">
              {heldItems.length > 0
                ? `${heldItems.join('. ')}. Choose another time, or leave the item out.`
                : conflict
                  ? `${SCHEDULE_ERRORS.SCHEDULING_CONFLICT} Choose another time in the Staff Availability panel, or book anyway with a reason.`
                  : hardClash && clash.messages.length > 0
                    ? `${clash.messages.join('. ')}. Choose another time.`
                    : failure instanceof ApiRequestError && failure.details?.length
                      ? failure.details
                          .map(
                            (d: { message?: string; path?: string }) =>
                              d.message || `${d.path} is invalid`,
                          )
                          .join('. ')
                      : errorMessage(failure, SCHEDULE_ERRORS)}
            </Callout>
            {conflict ? (
              <Input
                label="Reason to book anyway (Owner or Admin)"
                value={override}
                onChange={(e) => setOverride(e.target.value)}
              />
            ) : null}
          </div>
        ) : null}
        {note ? (
          <p role="status" data-testid="schedule-note" className="text-sm text-success">
            {note}
          </p>
        ) : null}
      </div>

      <aside className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2 min-[1440px]:grid-cols-1">
        <section
          aria-label="Staff Availability"
          className="flex flex-col gap-3 rounded-xl border border-divider bg-surface p-4 shadow-sm"
        >
          <nav aria-label="Availability" className="flex border-b border-divider">
            <span
              aria-current="page"
              className="flex-1 border-b-3 border-action py-2 text-center text-sm font-semibold text-action"
            >
              Staff Availability
            </span>
            <OriginLink
              href="/calendar/availability"
              className="flex-1 py-2 text-center text-sm font-semibold text-heading hover:text-action"
            >
              Edit My Availability
            </OriginLink>
          </nav>
          <StaffDayPanel
            staff={o.staff}
            staffUserId={panelStaff}
            date={form.date}
            startsAt={form.allDay ? undefined : startsAt}
            endsAt={form.allDay ? undefined : endsAt}
            excludeAppointmentId={record?.id}
            {...(form.typeId ? { typeId: form.typeId } : {})}
            onStaff={setPanelStaff}
            onDate={(d) => set('date', d)}
          />
        </section>

        <section
          aria-label="Appointment Summary"
          data-testid="appointment-summary"
          className="flex flex-col gap-3 rounded-xl border border-divider bg-surface p-4 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-action text-on-action"
            >
              <CalendarBlank weight="fill" className="size-5" />
            </span>
            <h2 className="flex-1 text-lg font-bold text-heading">Appointment Summary</h2>
            <a href="#client-information" className="text-sm font-semibold text-link underline">
              Edit
            </a>
          </div>
          <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-sm">
            {(
              [
                ['Client', contactName],
                ['Type', typeName],
                [
                  'Date & Time',
                  <span key="when">
                    {dateLabel}
                    <br />
                    {form.allDay
                      ? 'All day'
                      : `${timeLabel(form.start)} – ${timeLabel(form.end)}${zoneShort ? ` (${zoneShort})` : ''}`}
                  </span>,
                ],
                ['Duration', duration],
                // Review 2 (Appointments B4): the repeat and how many, before saving.
                ['Repeats', repeatText(form)],
                [
                  'Location',
                  form.method === 'IN_PERSON' ? (
                    <span key="where">
                      {['In Person', office].filter(Boolean).join(' – ')}
                      {room ? <br /> : null}
                      {room}
                    </span>
                  ) : form.method === 'OTHER' && form.otherVideoPlatform.trim() ? (
                    `${METHOD_LABELS.OTHER} (${form.otherVideoPlatform.trim()})`
                  ) : (
                    METHOD_LABELS[form.method]
                  ),
                ],
                ...(equipmentNames.length > 0
                  ? [['Equipment', equipmentNames.join(', ')] as [string, ReactNode]]
                  : []),
                ['Staff', staffNames.join(', ') || '—'],
                [
                  'Status',
                  <span key="s" className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className={`size-2.5 rounded-full ${form.status === 'CONFIRMED' ? 'bg-success' : 'bg-gold'}`}
                    />
                    {STATUS_LOOKS[form.status].label}
                  </span>,
                ],
                [
                  'Video Link',
                  form.method === 'VIDEO'
                    ? generating
                      ? 'Will be generated'
                      : form.videoUrl || '—'
                    : '—',
                ],
                ['Reminders', remindersLabel],
              ] as [string, ReactNode][]
            ).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-heading">{k}</dt>
                <dd className="min-w-0 break-words text-heading">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <Callout icon={Lightbulb} tone="blue" surface="info" titleStyle="tip" title="Pro Tip:">
          Keep your availability up to date so clients can easily find a time that works.{' '}
          <Link
            href="/calendar/availability"
            className="inline-flex items-center gap-1 font-semibold text-link hover:underline"
          >
            Edit My Availability
            <ArrowRight aria-hidden weight="bold" className="size-3" />
          </Link>
        </Callout>
      </aside>

      {record?.seriesId ? (
        <fieldset
          data-testid="edit-scope"
          className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 min-[1440px]:col-span-2"
        >
          <legend className="sr-only">Apply the changes to</legend>
          <span aria-hidden className="text-sm font-semibold text-heading">
            Apply the changes to
          </span>
          {SeriesScope.options.map((value) => (
            <Radio
              key={value}
              name="edit-scope"
              value={value}
              label={SERIES_SCOPE_LABELS[value]}
              checked={scope === value}
              onChange={() => setScope(value)}
            />
          ))}
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3 min-[1440px]:col-span-2">
        {embedded ? (
          <button
            type="button"
            onClick={embedded.onCancel}
            className="inline-flex min-h-11 items-center rounded-control border border-action px-6 text-sm font-semibold text-action hover:bg-folder-surface"
          >
            Cancel
          </button>
        ) : (
          <Link
            onClick={forgetKept}
            href={record ? `/calendar/${record.id}` : (cancelHref ?? '/calendar')}
            className="inline-flex min-h-11 items-center rounded-control border border-action px-6 text-sm font-semibold text-action hover:bg-folder-surface"
          >
            Cancel
          </Link>
        )}
        {record || embedded ? null : (
          <Button variant="secondary" disabled={busy || linkPending} onClick={saveDraft}>
            Save as Draft
          </Button>
        )}
        <Button
          type="submit"
          disabled={busy || linkPending || (conflict && !override.trim())}
          className="min-w-64 px-8"
        >
          {record ? 'Save Changes' : conflict ? 'Book Anyway' : 'Schedule Appointment'}
        </Button>
      </div>
    </form>
  );
}
