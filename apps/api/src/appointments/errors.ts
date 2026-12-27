import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { databaseErrorCode } from '@firmivra/db';
import {
  type AppointmentErrorCode,
  type ConflictResult,
  RESCHEDULE_CLOSED_MESSAGE,
  SAME_DAY_RESCHEDULE_MESSAGE,
  type SchedulingErrorCode,
  TEXTS_STOPPED_LABELS,
  type TextsStoppedReason,
} from '@firmivra/types';

const conflict = (
  code:
    | AppointmentErrorCode
    | SchedulingErrorCode
    | 'CLIENT_ARCHIVED'
    | 'CUTOFF_NOT_SUPPORTED'
    | 'LEAD_APPOINTMENT',
  message: string,
  details?: unknown,
) => new ConflictException({ code, message, ...(details === undefined ? {} : { details }) });

/**
 * 400 naming the field, as ZodValidationPipe does (`details: [{ path, message }]`), so the form
 * can mark it and keep the other values.
 */
const invalidField = (path: string, message: string) =>
  new BadRequestException({ code: 'VALIDATION_FAILED', message, details: [{ path, message }] });

/** The errors of the appointment routes (codes in packages/types/src/appointments). */
export const errors = {
  notFound: () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' }),
  forbidden: () =>
    new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' }),
  /** Staff hours are read-only (Settings review, Availability items 4 and 19; Rasel, Oct 24). */
  hoursReadOnly: () =>
    new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Working hours are set by an Owner or Admin. Ask them for a change.',
    }),
  slotTaken: () => conflict('SLOT_TAKEN', 'Someone else just took this time. Pick another.'),
  slotUnavailable: () => conflict('SLOT_UNAVAILABLE', 'This time is not available'),
  windowClosed: () =>
    conflict(
      'CHANGE_WINDOW_CLOSED',
      'It is too late to change this online. Please contact the firm.',
    ),
  /** R17: past the type's reschedule cutoff, before the start: cancel is still open. */
  rescheduleClosed: () => conflict('CHANGE_WINDOW_CLOSED', RESCHEDULE_CLOSED_MESSAGE),
  closed: () => conflict('APPOINTMENT_CLOSED', 'This appointment can no longer change'),
  /** Appointments Review 4 R13: the firm blocks a client's move to another time that same day. */
  sameDayBlocked: () => conflict('SAME_DAY_RESCHEDULE_BLOCKED', SAME_DAY_RESCHEDULE_MESSAGE),
  notStarted: () => conflict('APPOINTMENT_NOT_STARTED', 'This appointment has not started yet'),
  typeArchived: () => conflict('TYPE_ARCHIVED', 'This appointment type is archived'),
  blocksAppointment: () =>
    conflict('BLOCKS_APPOINTMENT', 'An appointment is scheduled in this time. Move it first.'),
  blockLimit: () =>
    conflict('BLOCK_LIMIT', 'This calendar has too many blocks. Delete some first.'),
  nothingFree: () =>
    conflict('NOTHING_FREE', 'Every part of this time is booked, so nothing was blocked.'),
  /** Staff blocking their own time say why (Octavia's Availability guide, items 6 and 9). */
  reasonRequired: () => invalidField('reason', 'Give a reason for blocking your time'),
  duplicateName: () =>
    conflict('DUPLICATE_NAME', 'An appointment type with this name already exists'),
  /** Review 2 (A2): a room's or an item's name already in use, with the message saying which. */
  duplicate: (message: string) => conflict('DUPLICATE_NAME', message),
  /** 409 with the conflict check's answer in `details`, so the form can show and offer a way out. */
  schedulingConflict: (result: ConflictResult) =>
    conflict(
      'SCHEDULING_CONFLICT',
      result.canOverride
        ? 'This time conflicts. Choose another time, or override with a reason.'
        : 'This time conflicts. Choose another time.',
      result,
    ),
  saveConflict: () =>
    conflict('SAVE_CONFLICT', 'Someone saved this appointment after you opened it. Reload it.'),
  videoNotConnected: () =>
    conflict('VIDEO_NOT_CONNECTED', 'Connect a video meeting integration to generate a link.'),
  // Advisory B11: Generate never saves an appointment without its link.
  videoLinkMissing: () =>
    conflict(
      'VIDEO_LINK_MISSING',
      'The staff member has no meeting link yet. Add it in Settings > Availability, or paste a link.',
    ),
  /** P4-1: a lead gets its appointment's confirmation and reminder by email only. */
  leadSms: () =>
    new BadRequestException({
      code: 'SMS_UNAVAILABLE',
      message: 'Text reminders are not sent to leads. Use email, or convert the lead to a client.',
    }),
  smsUnavailable: () =>
    new BadRequestException({
      code: 'SMS_UNAVAILABLE',
      message: 'Text reminders need the firm to turn on SMS and the contact to have a phone number',
    }),
  /** A-X07 (B21): the client's texts are stopped (communication_consents), with the reason. */
  smsStopped: (reason: TextsStoppedReason) =>
    new BadRequestException({
      code: 'SMS_STOPPED',
      message: `Text reminders can't go to this client: ${TEXTS_STOPPED_LABELS[reason]}. Use email or the portal; a new opt-in is recorded in Communications.`,
    }),
  /** 400 for something the form can send but the database cannot keep yet (see the PR's gaps). */
  unsupported: (message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message }),
  invalidField: (path: string, message: string) => invalidField(path, message),
  /** 400 at `path`: a booking or change in a meeting method its type does not offer (A1). */
  methodNotOffered: (path: string) =>
    invalidField(path, 'This appointment type is not offered that way. Choose another method.'),
  /**
   * P4-1: a lead's own appointment (no client yet) on a path that needs a client (the portal, the
   * waitlist, invoices, a client's own list): refused, never skipped.
   */
  /** P4-2: Convert to New client by a member who does not reach the lead (403). */
  leadOwnerConverts: () =>
    new ForbiddenException({
      code: 'FORBIDDEN',
      message: "The lead's owner can convert this lead.",
    }),
  leadAppointment: () =>
    conflict(
      'LEAD_APPOINTMENT',
      'This appointment is for a lead. Convert the lead to a client first.',
    ),
  /** R10's code: nothing new is booked for an archived client (restore the client first). */
  clientArchived: () => conflict('CLIENT_ARCHIVED', 'Restore the client first'),
  /** The same in the portal, worded for the client. */
  clientArchivedPortal: () =>
    conflict('CLIENT_ARCHIVED', 'Please contact the firm to book an appointment.'),
  /**
   * Client Portal Review 3 R17: clients cancel until the start, so a type has no cancel cutoff.
   */
  cutoffNotSupported: () =>
    conflict(
      'CUTOFF_NOT_SUPPORTED',
      'Clients can cancel any appointment until it starts: send 0 or leave it out.',
    ),
  /**
   * A calendar lock stayed busy (another change of the same calendar held it for 2 s): answered
   * like the rate limit (429 RATE_LIMITED) with a message of its own. A database with no
   * connection free is the global filter's 503 SERVICE_BUSY instead.
   */
  busy: () =>
    new HttpException(
      {
        code: 'RATE_LIMITED',
        message: 'This calendar is busy with another change. Try again in a moment.',
        // The global filter sends it as Retry-After.
        retryAfter: 2,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    ),
};

/** The database's own message behind a Prisma error (the pg adapter keeps it), or ''. */
function databaseMessage(error: unknown): string {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: unknown } } } | null)?.meta
    ?.driverAdapterError?.cause as { originalMessage?: unknown; message?: unknown } | undefined;
  const message = cause?.originalMessage ?? cause?.message;
  return typeof message === 'string' ? message : '';
}

/**
 * Whether the database refused a time because it is taken: the exclusion constraints that stop
 * double booking of a staff member or a client (23P01), or the appointments trigger's check
 * against blocked time (check_violation with its message). R0's rules in
 * packages/db/prisma/migrations/*_r0_appointments.
 */
export function isSlotConflict(error: unknown): boolean {
  const code = databaseErrorCode(error);
  if (code === '23P01') return true;
  return code === '23514' && databaseMessage(error).includes('overlaps blocked time');
}

/** Whether the staff member's exclusion constraint refused the time (not the client's). */
export function isStaffConflict(error: unknown): boolean {
  return (
    databaseErrorCode(error) === '23P01' &&
    databaseMessage(error).includes('appointments_no_double_booking_staff')
  );
}

/**
 * Review 2 (A2): whether the equipment's exclusion constraint refused the time (an item another
 * live appointment holds then). packages/db/prisma/migrations/*_r56_appointment_equipment.
 */
export function isEquipmentConflict(error: unknown): boolean {
  return (
    databaseErrorCode(error) === '23P01' &&
    databaseMessage(error).includes('appointment_equipment_no_double_booking')
  );
}

/** Whether a unique index refused the write (Prisma P2002, or the raw SQLSTATE). */
export function isUniqueViolation(error: unknown): boolean {
  return (
    (error as { code?: unknown } | null)?.code === 'P2002' || databaseErrorCode(error) === '23505'
  );
}

/**
 * Prisma could not get a connection from the pool (P2024) or start the transaction in time
 * (P2028): the database is busy, not broken.
 */
export function isPoolBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'P2024' || code === 'P2028';
}

/**
 * The database gave up on the transaction and it is safe to run it again: a deadlock (40P01) or
 * a serialization failure (40001); Prisma names both P2034. Two bookings that insert conflicting
 * rows at the same moment can deadlock in the exclusion constraints' checks (PostgreSQL aborts
 * one of them); run again, the loser meets the winner's row and answers 409 SLOT_TAKEN.
 */
export function isRetryable(error: unknown): boolean {
  if ((error as { code?: unknown } | null)?.code === 'P2034') return true;
  const code = databaseErrorCode(error);
  return code === '40P01' || code === '40001';
}
