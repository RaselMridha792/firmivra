'use client';

import type { BookableType, MySlot } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { FreeTimes } from './free-times';
import {
  APPOINTMENT_ERRORS,
  firstDay,
  LOCATION_LABELS,
  myAppointmentsKey,
  TAKEN,
  TimezoneSelector,
  today,
  when,
} from './shared';

/** Booking answers 404 for a kind of appointment that is no longer offered. */
const TYPE_GONE = new Set(['NOT_FOUND', 'TYPE_ARCHIVED']);
const BOOKING_ERRORS = {
  ...APPOINTMENT_ERRORS,
  NOT_FOUND: 'This kind of appointment is no longer offered.',
};

/**
 * "Schedule an Appointment": a modal with the booking steps (a kind of appointment, then a free
 * time, then confirm). `date` starts the day picker on a day picked in the month calendar; `typeId`
 * (a booking link's, Review 2 row 3) starts on that kind, or says it can't be booked online;
 * `packageId` (S12) is the package whose page it came from, named on a booking of that kind.
 */
export function ScheduleModal({
  slug,
  open,
  date,
  typeId,
  packageId,
  clientTimezone,
  firmTimezone,
  onTimezoneChange,
  onClose,
  onBooked,
}: {
  slug: string;
  open: boolean;
  date?: string;
  typeId?: string;
  packageId?: string;
  clientTimezone?: string;
  firmTimezone?: string;
  onTimezoneChange?: (tz: string) => void;
  onClose: () => void;
  /** Booked: the page says so above the list. */
  onBooked: (text: string) => void;
}) {
  return (
    <Modal open={open} title="Schedule an Appointment" onClose={onClose}>
      {open ? (
        <BookableTypes
          slug={slug}
          date={date}
          typeId={typeId}
          packageId={packageId}
          clientTimezone={clientTimezone}
          firmTimezone={firmTimezone}
          onTimezoneChange={onTimezoneChange}
          onBooked={onBooked}
        />
      ) : null}
    </Modal>
  );
}

function BookableTypes({
  slug,
  date,
  typeId,
  packageId,
  clientTimezone,
  firmTimezone,
  onTimezoneChange,
  onBooked,
}: {
  slug: string;
  date?: string;
  typeId?: string;
  packageId?: string;
  clientTimezone?: string;
  firmTimezone?: string;
  onTimezoneChange?: (tz: string) => void;
  onBooked: (text: string) => void;
}) {
  const types = useApiQuery([...myAppointmentsKey(slug), 'types'], () =>
    api.myAppointments(slug).types(),
  );
  return (
    <PageState query={types} empty="There are no appointments to book online. Please contact us.">
      {(list) => (
        <Booking
          slug={slug}
          types={list}
          initialDate={date}
          initialTypeId={typeId}
          packageId={packageId}
          clientTimezone={clientTimezone}
          firmTimezone={firmTimezone}
          onTimezoneChange={onTimezoneChange}
          onBooked={onBooked}
          onTypeGone={() => void types.refetch()}
        />
      )}
    </PageState>
  );
}

function Booking({
  slug,
  types,
  initialDate,
  initialTypeId,
  packageId,
  clientTimezone,
  firmTimezone,
  onTimezoneChange,
  onBooked,
  onTypeGone,
}: {
  slug: string;
  types: BookableType[];
  initialDate?: string;
  /** A booking link's type: booking starts on it, or says it can't be booked online. */
  initialTypeId?: string;
  /** S12: the package page the link came from; sent with a booking of the link's type only. */
  packageId?: string;
  clientTimezone?: string;
  firmTimezone?: string;
  onTimezoneChange?: (tz: string) => void;
  onBooked: (text: string) => void;
  onTypeGone: () => void;
}) {
  const [first] = useState(() => today(clientTimezone));
  const [type, setType] = useState<BookableType | null>(
    () => types.find((t) => t.id === initialTypeId) ?? null,
  );
  // The link's type is not one this client can book now (archived, or not bookable online).
  const [linkRefused] = useState(
    () => initialTypeId !== undefined && !types.some((t) => t.id === initialTypeId),
  );
  const [date, setDate] = useState(() =>
    initialDate && initialDate > first ? initialDate : first,
  );
  const [picked, setPicked] = useState<MySlot | null>(null);
  const [round, setRound] = useState(0);
  const book = useApiMutation(
    (slot: MySlot) =>
      api.myAppointments(slug).book({
        typeId: type?.id ?? '',
        startsAt: slot.startsAt,
        ...(packageId && type?.id === initialTypeId ? { packageId } : {}),
      }),
    { invalidate: myAppointmentsKey(slug) },
  );
  const choose = (next: BookableType) => {
    setType(next);
    setPicked(null);
    book.reset();
  };
  const confirm = (slot: MySlot) =>
    book.mutate(slot, {
      onSuccess: (appointment) => {
        onBooked(
          `Booked: ${appointment.type?.name ?? 'Appointment'} with ${appointment.staffName}, ${when(appointment.startsAt, clientTimezone, firmTimezone)}.`,
        );
      },
      onError: (error) => {
        const code = errorCode(error) ?? '';
        if (TYPE_GONE.has(code)) {
          setType(null);
          setPicked(null);
          onTypeGone();
          return;
        }
        if (!TAKEN.has(code)) return;
        setPicked(null);
        setRound(round + 1);
      },
    });

  return (
    <div className="flex flex-col gap-4">
      {onTimezoneChange && clientTimezone ? (
        <div className="flex justify-end">
          <TimezoneSelector
            value={clientTimezone}
            onChange={onTimezoneChange}
            firmTimezone={firmTimezone}
          />
        </div>
      ) : null}
      {linkRefused ? (
        <p
          role="alert"
          data-testid="booking-link-refused"
          className="rounded-card border border-border bg-canvas p-3 text-sm text-text"
        >
          The appointment in your booking link can't be booked online now. Choose another kind of
          appointment below, or contact us.
        </p>
      ) : null}
      <div role="group" aria-label="Kind of appointment" className="grid gap-3 sm:grid-cols-2">
        {types.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={type?.id === item.id}
            onClick={() => choose(item)}
            className={`rounded-card border p-4 text-left ${type?.id === item.id ? 'border-firm-primary bg-folder-surface' : 'border-border bg-surface hover:bg-canvas'}`}
          >
            <span className="block font-semibold text-heading">{item.name}</span>
            {item.serviceName && item.serviceName !== item.name ? (
              <span className="block text-sm text-text">{item.serviceName}</span>
            ) : null}
            <span className="block text-sm text-muted">
              {item.durationMinutes} minutes · {LOCATION_LABELS[item.locationKind]}
            </span>
          </button>
        ))}
      </div>
      {type ? (
        <FreeTimes
          slug={slug}
          typeId={type.id}
          date={date}
          min={firstDay(first)}
          picked={picked}
          round={round}
          clientTimezone={clientTimezone}
          onDate={(next) => {
            setDate(next);
            setPicked(null);
            book.reset();
          }}
          onPick={setPicked}
        />
      ) : null}
      {type && picked ? (
        <div className="flex flex-col items-start gap-2 rounded-card border border-border bg-canvas p-4">
          <p className="text-sm text-text">
            {type.name} · {when(picked.startsAt, clientTimezone, firmTimezone)}
          </p>
          <Button variant="dark" onClick={() => confirm(picked)} disabled={book.isPending}>
            {book.isPending ? 'Booking…' : 'Confirm booking'}
          </Button>
        </div>
      ) : null}
      {book.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(book.error, BOOKING_ERRORS)}
        </p>
      ) : null}
    </div>
  );
}
