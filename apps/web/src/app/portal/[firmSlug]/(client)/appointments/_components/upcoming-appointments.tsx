'use client';

import {
  type AppointmentStatus,
  CancelMyAppointmentRequest,
  type MyAppointment,
  type MySlot,
  type MyWaitlist,
  RESCHEDULE_CLOSED_MESSAGE,
} from '@firmivra/types';
import { Badge, Button, Card, Input } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowRight, Clock, EllipsisVertical, MapPin, Phone, Video } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import { FreeTimes } from './free-times';
import { useMyWaitlist, WaitlistRow } from './waitlist-row';
import {
  APPOINTMENT_ERRORS,
  dateTile,
  dayOf,
  firstDay,
  myAppointmentsKey,
  STALE,
  TAKEN,
  timeRange,
  today,
  when,
} from './shared';

/** A line above the list: what just changed, or why a change could not be made. */
export type Notice = { text: string; failed: boolean };

/**
 * Reschedule or Cancel asked for from Quick Actions, pinned to one row by `id`; `n` tells
 * repeated asks apart.
 */
export type ActionRequest = { kind: 'reschedule' | 'cancel'; id: string; n: number };

type Action = ActionRequest['kind'];

const STATUS: Record<
  AppointmentStatus,
  { label: string; tone: 'info' | 'success' | 'danger' | 'neutral' }
> = {
  SCHEDULED: { label: 'Booked', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
  NO_SHOW: { label: 'Missed', tone: 'neutral' },
};

/**
 * Client Portal Review 3 R16: the lifecycle (Booked, Please Confirm, Completed, Cancelled, Missed)
 * apart from the timing (Upcoming, In Progress or Ended). Staff close an appointment after it ends; until they
 * do, an ended one is still Booked, and Ended says so.
 */
const statusOf = (item: MyAppointment) =>
  item.status === 'SCHEDULED' && item.needsConfirmation
    ? { label: 'Please Confirm', tone: 'neutral' as const }
    : STATUS[item.status];
const ended = (item: MyAppointment) => Date.parse(item.endsAt) <= Date.now();
const started = (item: MyAppointment) => Date.parse(item.startsAt) <= Date.now();
/** R17: the client's own booked appointment can be cancelled any time before it starts. */
const cancellable = (item: MyAppointment) =>
  item.status === 'SCHEDULED' && !item.attending && !started(item);

/** R17: it can be moved online until its type's cutoff; Cancel can still be open after that. */
const reschedulable = (item: MyAppointment) =>
  Boolean(
    item.type &&
    item.reschedulableUntil &&
    Date.parse(item.reschedulableUntil) > Date.now() &&
    cancellable(item),
  );

/** The appointment Quick Actions' Reschedule or Cancel opens: the soonest one that allows it. */
export const targetOf = (items: MyAppointment[], kind: Action) =>
  items.find(kind === 'cancel' ? cancellable : reschedulable);

/**
 * The client's scheduled appointments, soonest first, then the two latest past ones (R16: never a
 * cancelled one, which is in View All only). Each upcoming row's menu has Cancel until
 * the start, and Reschedule until its type's cutoff (R17).
 */
export function UpcomingAppointments({
  slug,
  upcoming,
  past,
  notice,
  onNotice,
  request,
  focusedAppointmentId,
  onRequestDone,
  onViewAll,
  clientTimezone,
  firmTimezone,
}: {
  slug: string;
  upcoming: UseQueryResult<MyAppointment[]>;
  past: UseQueryResult<MyAppointment[]>;
  notice: Notice | null;
  onNotice: (notice: Notice | null) => void;
  request: ActionRequest | null;
  focusedAppointmentId?: string;
  /** The row Quick Actions opened closed its panel, finished or failed. */
  onRequestDone: () => void;
  onViewAll: () => void;
  clientTimezone?: string;
  firmTimezone?: string;
}) {
  // Appointments A3: the client's waitlist entries, for each row's earlier-time offer.
  const waitlist = useMyWaitlist(slug);
  return (
    <Card variant="elevated" className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold text-heading 2xl:text-2xl">
          Upcoming Appointments
        </h2>
        <button
          type="button"
          onClick={onViewAll}
          className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold whitespace-nowrap text-firm-text hover:underline"
        >
          View All <ArrowRight aria-hidden className="size-4" />
        </button>
      </div>
      {notice ? (
        <p
          role={notice.failed ? 'alert' : 'status'}
          className={`mb-2 text-sm font-medium ${notice.failed ? 'text-danger' : 'text-success'}`}
        >
          {notice.text}
        </p>
      ) : null}
      <PageState query={upcoming}>
        {(items) => {
          const recent = (past.data ?? [])
            .filter((item) => item.status !== 'CANCELLED')
            .slice(0, 2);
          return (
            <ul className="flex flex-col divide-y divide-border">
              {!items.length ? (
                <li className="py-4 text-sm text-muted">You have no upcoming appointments.</li>
              ) : null}
              {items.map((item) => (
                <Upcoming
                  key={item.id}
                  slug={slug}
                  item={item}
                  waitlist={waitlist}
                  ask={item.id === request?.id ? request : null}
                  focus={item.id === focusedAppointmentId}
                  onFinish={item.id === request?.id ? onRequestDone : undefined}
                  onNotice={onNotice}
                  clientTimezone={clientTimezone}
                  firmTimezone={firmTimezone}
                  onStale={(error) => {
                    // R17: the reschedule cutoff passed while the page was open; Cancel stays.
                    const text =
                      errorCode(error) === 'CHANGE_WINDOW_CLOSED' && cancellable(item)
                        ? RESCHEDULE_CLOSED_MESSAGE
                        : errorMessage(error, APPOINTMENT_ERRORS);
                    onNotice({ text, failed: true });
                    void upcoming.refetch();
                  }}
                />
              ))}
              {recent.map((item) => (
                <li key={item.id} data-testid="past-appointment" className="py-4">
                  <AppointmentRow
                    item={item}
                    clientTimezone={clientTimezone}
                    firmTimezone={firmTimezone}
                  />
                </li>
              ))}
            </ul>
          );
        }}
      </PageState>
    </Card>
  );
}

/** Every past appointment, newest first ("View All" and "View Appointment History"). */
export function AppointmentHistory({
  past,
  clientTimezone,
  firmTimezone,
}: {
  past: UseQueryResult<MyAppointment[]>;
  clientTimezone?: string;
  firmTimezone?: string;
}) {
  return (
    <PageState query={past} empty="You have no past appointments yet.">
      {(items) => (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="py-4">
              <AppointmentRow
                item={item}
                clientTimezone={clientTimezone}
                firmTimezone={firmTimezone}
              />
            </li>
          ))}
        </ul>
      )}
    </PageState>
  );
}

/** The mockup's row: date tile, title, time range, place, status, and the row menu. */
function AppointmentRow({
  item,
  menu,
  join = false,
  clientTimezone,
  firmTimezone,
}: {
  item: MyAppointment;
  menu?: ReactNode;
  /** Show the video join link (upcoming rows only). */
  join?: boolean;
  clientTimezone?: string;
  firmTimezone?: string;
}) {
  const tile = dateTile(item.startsAt, clientTimezone);
  const status = statusOf(item);
  return (
    <div className="flex gap-4">
      <div className="flex w-16 shrink-0 flex-col items-center justify-center rounded-card bg-info-soft py-2 text-heading">
        <span className="text-xs font-semibold uppercase">{tile.month}</span>
        <span className="font-display text-2xl font-bold">{tile.day}</span>
        <span className="text-xs">{tile.weekday}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        {/* R16: two badges and the menu; on a phone they wrap below the name, never sideways. */}
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <p className="min-w-0 font-semibold break-words text-heading">
            {item.type?.name ?? 'Appointment'}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            <span className={status.tone === 'info' ? '[&>span]:text-firm-text' : undefined}>
              <Badge tone={status.tone}>{status.label}</Badge>
            </span>
            {item.status === 'SCHEDULED' ? (
              <Badge tone="neutral">
                {ended(item) ? 'Ended' : started(item) ? 'In Progress' : 'Upcoming'}
              </Badge>
            ) : null}
            {menu}
          </div>
        </div>
        <p className="flex items-center gap-2 text-text">
          <Clock aria-hidden className="size-4 shrink-0 text-heading" />
          <span>{timeRange(item.startsAt, item.endsAt, clientTimezone, firmTimezone)}</span>
        </p>
        <Place item={item} join={join && !ended(item)} />
      </div>
    </div>
  );
}

function Place({ item, join }: { item: MyAppointment; join: boolean }) {
  const details = item.locationDetails;
  const link = details?.startsWith('https://') ? details : null;
  const Icon =
    item.locationKind === 'VIDEO' ? Video : item.locationKind === 'PHONE' ? Phone : MapPin;
  const label =
    item.locationKind === 'VIDEO'
      ? 'Virtual'
      : item.locationKind === 'PHONE'
        ? 'Phone call'
        : (details ?? 'In person');
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-text">
      <Icon aria-hidden className="size-4 shrink-0 text-heading" />
      <span className="break-words">
        {label}
        {item.locationKind === 'PHONE' && details && !link ? ` · ${details}` : null}
        <span className="text-muted"> · with {item.staffName}</span>
      </span>
      {link && join ? (
        <a href={link} target="_blank" rel="noreferrer" className="break-all text-firm-text">
          Join link
        </a>
      ) : null}
    </p>
  );
}

function Upcoming({
  slug,
  item,
  waitlist,
  ask,
  focus = false,
  onFinish,
  onNotice,
  onStale,
  clientTimezone,
  firmTimezone,
}: {
  slug: string;
  item: MyAppointment;
  waitlist: UseQueryResult<MyWaitlist>;
  /** Quick Actions asked for this row's Reschedule or Cancel: open it and bring it into view. */
  ask: ActionRequest | null;
  focus?: boolean;
  /** Quick Actions' panel on this row closed, finished or failed. */
  onFinish?: () => void;
  onNotice: (notice: Notice | null) => void;
  /** The cutoff passed or the firm changed it meanwhile: say why and refresh the list. */
  onStale: (error: unknown) => void;
  clientTimezone?: string;
  firmTimezone?: string;
}) {
  const [action, setAction] = useState<Action | null>(ask?.kind ?? null);
  // A new Quick Actions ask (its `n` changes) opens that panel; the row keeps its key and focus.
  const [askSeen, setAskSeen] = useState(ask?.n);
  if (ask && ask.n !== askSeen) {
    setAskSeen(ask.n);
    setAction(ask.kind);
  }
  const rowRef = useRef<HTMLLIElement>(null);
  const askN = ask?.n;
  useEffect(() => {
    if (askN !== undefined) rowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [askN]);
  useEffect(() => {
    if (focus) rowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus]);
  const open = (next: Action) => {
    setAction(action === next ? null : next);
    if (action === next) onFinish?.();
    onNotice(null);
  };
  const done = (text: string) => () => {
    setAction(null);
    onFinish?.();
    onNotice({ text, failed: false });
  };
  const stale = (error: unknown) => {
    setAction(null);
    onFinish?.();
    onStale(error);
  };

  // R13: a firm that blocks same-day reschedules still lets the client move it to another day,
  // so Reschedule stays; the picker says why its own day has no times (FreeTimes).
  const canReschedule = reschedulable(item);

  return (
    <li data-testid="my-appointment" ref={rowRef} className="flex flex-col gap-3 py-4">
      <AppointmentRow
        item={item}
        join
        clientTimezone={clientTimezone}
        firmTimezone={firmTimezone}
        menu={
          // Cancel stays until the start, whether or not the appointment can be moved.
          cancellable(item) ? (
            <RowMenu
              item={item}
              canReschedule={canReschedule}
              clientTimezone={clientTimezone}
              firmTimezone={firmTimezone}
              onChoose={open}
            />
          ) : null
        }
      />
      {/* Review 2 (B9): the firm's instructions, when it shows them in the portal. */}
      {item.instructions ? (
        <p
          className="text-sm whitespace-pre-line text-text"
          data-testid="my-appointment-instructions"
        >
          <span className="font-semibold text-heading">Instructions: </span>
          {item.instructions}
        </p>
      ) : null}
      {/* Review 2 (row 8): the firm booked it and asks the client to confirm. */}
      {item.needsConfirmation ? (
        <ConfirmPrompt
          slug={slug}
          id={item.id}
          onDone={done('Your appointment is confirmed.')}
          onStale={stale}
        />
      ) : null}
      {started(item) ? null : (
        <WaitlistRow
          slug={slug}
          item={item}
          waitlist={waitlist}
          onNotice={onNotice}
          clientTimezone={clientTimezone}
          firmTimezone={firmTimezone}
        />
      )}
      {!canReschedule ? (
        <p className="text-xs text-muted">
          {/* Appointments A1: another client's group appointment, read only. */}
          {item.attending
            ? 'You are attending as a guest. To change this appointment, please contact us.'
            : cancellable(item)
              ? item.type
                ? RESCHEDULE_CLOSED_MESSAGE
                : 'To reschedule this appointment, please contact us.'
              : 'This appointment has started. To change it, please contact us.'}
        </p>
      ) : null}
      {action === 'reschedule' && item.type && canReschedule ? (
        <Reschedule
          slug={slug}
          item={item}
          typeId={item.type.id}
          clientTimezone={clientTimezone}
          firmTimezone={firmTimezone}
          onDone={done('Your appointment was moved.')}
          onStale={stale}
        />
      ) : null}
      {action === 'cancel' ? (
        <Cancel
          slug={slug}
          id={item.id}
          item={item}
          clientTimezone={clientTimezone}
          firmTimezone={firmTimezone}
          onDone={done('Your appointment was cancelled.')}
          onStale={stale}
        />
      ) : null}
    </li>
  );
}

/**
 * The row's ⋮ menu: Cancel until the start and Reschedule until the type's cutoff (R17), with
 * the last moment for each below the items. Arrow keys, Home and End move between items; Escape and a
 * choice return focus to the button.
 */
function RowMenu({
  item,
  canReschedule,
  clientTimezone,
  firmTimezone,
  onChoose,
}: {
  item: MyAppointment;
  canReschedule: boolean;
  clientTimezone?: string;
  firmTimezone?: string;
  onChoose: (action: Action) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const choose = (action: Action) => {
    close();
    onChoose(action);
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'ArrowDown'
        ? (at + 1) % items.length
        : event.key === 'ArrowUp'
          ? (at - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };
  const itemClass =
    'flex w-full rounded-control px-3 py-2 text-left text-sm text-text hover:bg-canvas focus:bg-canvas';
  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Actions for ${when(item.startsAt, clientTimezone, firmTimezone)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        onClick={() => setOpen(!open)}
        className="flex size-8 items-center justify-center rounded-control text-muted hover:bg-canvas"
      >
        <EllipsisVertical aria-hidden className="size-5" />
      </button>
      {open ? (
        <div className="absolute top-full right-0 z-10 mt-1 w-64 rounded-card border border-border bg-surface p-2 shadow-lg">
          <div
            ref={menuRef}
            id={`${id}-menu`}
            role="menu"
            aria-label={`Actions for ${when(item.startsAt, clientTimezone, firmTimezone)}`}
            aria-describedby={`${id}-note`}
            onKeyDown={move}
            className="flex flex-col"
          >
            {/* Free times are per kind of appointment: one without a kind can only be cancelled. */}
            {canReschedule ? (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={itemClass}
                onClick={() => choose('reschedule')}
              >
                Reschedule
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={itemClass}
              onClick={() => choose('cancel')}
            >
              Cancel
            </button>
          </div>
          <p id={`${id}-note`} className="px-3 py-2 text-xs text-muted">
            {!canReschedule || !item.reschedulableUntil
              ? 'To reschedule, please contact us.'
              : item.reschedulableUntil === item.cancellableUntil
                ? `You can change this online until ${when(item.reschedulableUntil, clientTimezone, firmTimezone)}.`
                : `You can reschedule online until ${when(item.reschedulableUntil, clientTimezone, firmTimezone)}, and cancel until it starts.`}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Reschedule({
  slug,
  item,
  typeId,
  clientTimezone,
  firmTimezone,
  onDone,
  onStale,
}: {
  slug: string;
  item: MyAppointment;
  typeId: string;
  clientTimezone?: string;
  firmTimezone?: string;
  onDone: () => void;
  onStale: (error: unknown) => void;
}) {
  const [first] = useState(() => today(clientTimezone));
  // Start at the appointment's own day (the client's calendar date), never before today.
  const [date, setDate] = useState(() => {
    const day = dayOf(new Date(item.startsAt), clientTimezone);
    return day < first ? first : day;
  });
  const [picked, setPicked] = useState<MySlot | null>(null);
  const [round, setRound] = useState(0);
  // Review 2 (row 8): the message is given before the list reloads, which may unmount this.
  const move = useApiMutation(
    (slot: MySlot) => api.myAppointments(slug).reschedule(item.id, { startsAt: slot.startsAt }),
    { invalidate: myAppointmentsKey(slug), onSuccess: onDone },
  );
  return (
    <div className="flex flex-col items-start gap-3 rounded-card border border-border bg-canvas p-4">
      <FreeTimes
        slug={slug}
        typeId={typeId}
        excludeAppointmentId={item.id}
        current={item.startsAt}
        date={date}
        min={firstDay(first)}
        picked={picked}
        round={round}
        clientTimezone={clientTimezone}
        onDate={(next) => {
          setDate(next);
          setPicked(null);
          move.reset();
        }}
        onPick={setPicked}
      />
      <Button
        variant="dark"
        disabled={!picked || move.isPending}
        onClick={() =>
          picked &&
          move.mutate(picked, {
            onError: (error) => {
              const code = errorCode(error) ?? '';
              if (STALE.has(code)) return onStale(error);
              if (!TAKEN.has(code)) return;
              setPicked(null);
              setRound(round + 1);
            },
          })
        }
      >
        {move.isPending
          ? 'Moving…'
          : picked
            ? `Move to ${when(picked.startsAt, clientTimezone, firmTimezone)}`
            : 'Pick a new time'}
      </Button>
      {move.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(move.error, APPOINTMENT_ERRORS)}
        </p>
      ) : null}
    </div>
  );
}

function Cancel({
  slug,
  id,
  item,
  clientTimezone,
  firmTimezone,
  onDone,
  onStale,
}: {
  slug: string;
  id: string;
  item?: MyAppointment;
  clientTimezone?: string;
  firmTimezone?: string;
  onDone: () => void;
  onStale: (error: unknown) => void;
}) {
  const form = useForm({
    resolver: zodResolver(CancelMyAppointmentRequest),
    defaultValues: { reason: '' },
  });
  // Review 2 (row 8): a cancelled appointment leaves the list, and this with it: the message is
  // given before the list reloads.
  const cancel = useApiMutation(
    (body: CancelMyAppointmentRequest) => api.myAppointments(slug).cancel(id, body),
    { invalidate: myAppointmentsKey(slug), onSuccess: onDone },
  );
  return (
    <form
      onSubmit={form.handleSubmit((body) =>
        cancel.mutate(body, {
          onError: (error) => (STALE.has(errorCode(error) ?? '') ? onStale(error) : undefined),
        }),
      )}
      noValidate
      className="flex flex-col items-start gap-3 rounded-card border border-border bg-canvas p-4"
    >
      {item ? (
        <p className="text-sm text-text">
          Cancelling appointment: {when(item.startsAt, clientTimezone, firmTimezone)}.
        </p>
      ) : null}
      <div className="w-full">
        <Input
          label="Reason (optional)"
          error={form.formState.errors.reason?.message}
          {...form.register('reason')}
        />
      </div>
      <Button type="submit" variant="dark" disabled={cancel.isPending}>
        {cancel.isPending ? 'Cancelling…' : 'Cancel this appointment'}
      </Button>
      {cancel.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(cancel.error, APPOINTMENT_ERRORS)}
        </p>
      ) : null}
    </form>
  );
}

/** Review 2 (row 8): the firm booked this and asks the client to confirm it. */
function ConfirmPrompt({
  slug,
  id,
  onDone,
  onStale,
}: {
  slug: string;
  id: string;
  onDone: () => void;
  onStale: (error: unknown) => void;
}) {
  // Review 2 (row 8): once confirmed, the reloaded list no longer asks, so this prompt unmounts:
  // "Your appointment is confirmed." is given before the list reloads, never lost with it.
  const confirm = useApiMutation(() => api.myAppointments(slug).confirm(id), {
    invalidate: myAppointmentsKey(slug),
    onSuccess: onDone,
  });
  return (
    <div
      data-testid="my-appointment-confirm"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-canvas p-3"
    >
      <p className="text-sm text-text">We booked this for you. Please confirm it.</p>
      <Button
        variant="dark"
        disabled={confirm.isPending}
        onClick={() =>
          confirm.mutate(undefined, {
            onError: (error) => (STALE.has(errorCode(error) ?? '') ? onStale(error) : undefined),
          })
        }
      >
        {confirm.isPending ? 'Confirming…' : 'Confirm Appointment'}
      </Button>
      {confirm.error && !STALE.has(errorCode(confirm.error) ?? '') ? (
        <p role="alert" className="w-full text-sm text-danger">
          {errorMessage(confirm.error, APPOINTMENT_ERRORS)}
        </p>
      ) : null}
    </div>
  );
}
