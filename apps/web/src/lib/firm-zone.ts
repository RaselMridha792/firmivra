'use client';

import { api } from './api';
import { useApiQuery } from './query';

/**
 * Dashboard and Audit Log Review 2, R01 ("consistently across the system"): times shown in the
 * firm's time zone with the zone named, whatever the viewer's computer is set to. The zone is the
 * one the header clock reads (the shared `availability` query, so one request for the whole
 * workspace). Until it arrives, and if it can't be read, the device's zone is used and still
 * named. Stored times stay UTC.
 */
export function useFirmZone(): string | undefined {
  return useApiQuery(['availability'], () => api.availability.get()).data?.timezone;
}

const parts = (zone: string | undefined, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...(zone ? { timeZone: zone } : {}), ...o });

/** A moment as "Nov 15, 2026, 2:50 PM CST" in `zone`. */
export const zonedWhen = (iso: string, zone: string | undefined): string =>
  parts(zone, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));

/** The day of a moment in `zone`, as "Nov 15, 2026". */
export const zonedDay = (iso: string, zone: string | undefined): string =>
  parts(zone, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));

/** Numeric calendar parts for a moment in `zone`, without parsing a locale-formatted date string. */
export const zonedDateParts = (iso: string, zone: string | undefined) => {
  const values = Object.fromEntries(
    parts(zone, { year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, value]),
  );
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
};

/** The time of a moment in `zone` with the zone named: "2:50 PM CST". */
export const zonedTime = (iso: string, zone: string | undefined): string =>
  parts(zone, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));

/** The firm's wall-clock date and time for a `datetime-local` field. */
export function zonedInputDateTime(iso: string, zone: string): string {
  const values = Object.fromEntries(
    parts(zone, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

/** Convert a firm-local wall-clock time to an instant; null means the DST time does not exist. */
export function zonedInputToIso(value: string, zone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const wanted = match.slice(1).map(Number);
  const target = Date.UTC(wanted[0]!, wanted[1]! - 1, wanted[2]!, wanted[3]!, wanted[4]!);
  let candidate = target;
  const formatter = parts(zone, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });
  for (let i = 0; i < 5; i += 1) {
    const values = Object.fromEntries(
      formatter.formatToParts(new Date(candidate)).map(({ type, value: part }) => [type, part]),
    );
    const actual = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
    );
    candidate += target - actual;
  }
  const values = Object.fromEntries(
    formatter.formatToParts(new Date(candidate)).map(({ type, value: part }) => [type, part]),
  );
  const found = [values.year, values.month, values.day, values.hour, values.minute].map(Number);
  return found.every((part, index) => part === wanted[index])
    ? new Date(candidate).toISOString()
    : null;
}

/** Compare calendar days in the firm's zone rather than the viewer's browser zone. */
export const zonedDayKey = (iso: string, zone: string | undefined): string =>
  new Intl.DateTimeFormat('en-CA', {
    ...(zone ? { timeZone: zone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
