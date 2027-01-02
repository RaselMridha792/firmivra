import { Injectable } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import {
  type AppointmentAction,
  type AppointmentEvent,
  AppointmentNoticeReason,
  type AppointmentRecord,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { APPOINTMENT_NOTICE_SENT, CONFIRMATION_SENT } from './appointment-notices.js';
import { type AppointmentRow, memberNames } from './calendar-data.js';
import { REMINDER_NOT_SENT, reminderKey } from './notice-words.js';
import type { SentNotice } from './scheduling-data.js';
import {
  AUDIT_ACTIONS,
  HISTORY_AUDIT_ACTIONS,
  type HistoryMetadata,
  historyEvents,
  historyUserIds,
  placement,
} from './history.js';
import { clientOrLeadName } from './appointment-party.js';

type Placed = { startsAt: Date; endsAt: Date; staffUserId: string };

/** History rows are read from this long before the appointment's creation time. */
const HISTORY_CLOCK_SLACK_MS = 60_000;

/**
 * Writes and reads an appointment's history (R12 Decisions: no table of its own). Each change
 * is one audit row: the actor from the request, and in the metadata who acted (staff or the
 * client), the client's id and the times and staff member before and after. Never names, and
 * never the reason's text.
 */
@Injectable()
export class AppointmentHistory {
  constructor(private readonly audit: AuditService) {}

  /**
   * In the change's own transaction: the change and its history row land together or not at all
   * (#108 review); a retried booking never meets itself as a taken slot.
   */
  async record(
    tx: TxClient,
    action: AppointmentAction,
    /** P4-1: a lead's own appointment (no client yet) names its lead's id. */
    appointment: { id: string; clientId: string | null; leadId?: string | null },
    change: { by: 'STAFF' | 'CLIENT'; from: Placed | null; to: Placed | null; reason?: unknown },
  ): Promise<void> {
    const metadata: HistoryMetadata = {
      by: change.by,
      clientId: appointment.clientId,
      ...(appointment.clientId === null && appointment.leadId
        ? { leadId: appointment.leadId }
        : {}),
      from: change.from && placement(change.from),
      to: change.to && placement(change.to),
      ...(action === 'CANCELLED' ? { reasonGiven: typeof change.reason === 'string' } : {}),
    };
    await this.audit.logIn(
      tx,
      AUDIT_ACTIONS[action],
      { type: 'appointment', id: appointment.id },
      metadata,
    );
  }

  /**
   * Review 2 (B8): the reminders sent by hand (Send Reminder), one notice per channel asked for:
   * SENT when it went out, FAILED when it could not (no sender, a closed or past appointment).
   * With them, each configured reminder that reached nobody on its channel, with the reason.
   */
  async sentNotices(
    tx: TxClient,
    businessId: string,
    appointment: { id: string; createdAt: Date },
  ): Promise<SentNotice[]> {
    const rows = await tx.auditLog.findMany({
      where: {
        businessId,
        createdAt: { gte: new Date(appointment.createdAt.getTime() - HISTORY_CLOCK_SLACK_MS) },
        entityType: 'appointment',
        entityId: appointment.id,
        // Review 2 (B8): the confirmation (and its request to confirm) too, not only reminders.
        action: {
          in: [
            'appointment.reminder_sent',
            CONFIRMATION_SENT,
            APPOINTMENT_NOTICE_SENT,
            REMINDER_NOT_SENT,
          ],
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { createdAt: true, metadata: true, action: true },
    });
    const missed = await this.missedReminders(
      tx,
      businessId,
      appointment.id,
      rows.filter((r) => r.action === REMINDER_NOT_SENT).map((r) => r.metadata),
    );
    const others = rows.filter((r) => r.action !== REMINDER_NOT_SENT);
    const sent = others.flatMap((r) => {
      const m = (r.metadata ?? {}) as {
        channels?: unknown;
        delivered?: unknown;
        kind?: unknown;
        reason?: unknown;
      };
      const kind =
        r.action === CONFIRMATION_SENT
          ? ('CONFIRMATION' as const)
          : r.action === APPOINTMENT_NOTICE_SENT
            ? m.kind
            : ('REMINDER' as const);
      const channels = Array.isArray(m.channels) ? m.channels : ['EMAIL'];
      return channels
        .filter((c): c is SentNotice['channel'] => c === 'EMAIL' || c === 'SMS' || c === 'PORTAL')
        .filter(
          () =>
            kind === 'CONFIRMATION' ||
            kind === 'REMINDER' ||
            kind === 'UPDATE' ||
            kind === 'RESCHEDULE' ||
            kind === 'COMPLETED' ||
            kind === 'NO_SHOW',
        )
        .map((channel) => {
          // Send Reminder goes by email only, whatever else was asked for.
          const noSender = kind === 'REMINDER' && channel !== 'EMAIL';
          const went = m.delivered === true && !noSender;
          const reason = AppointmentNoticeReason.safeParse(noSender ? 'EMAIL_ONLY' : m.reason);
          return {
            at: r.createdAt.toISOString(),
            kind: kind as SentNotice['kind'],
            channel,
            status: went ? ('SENT' as const) : ('FAILED' as const),
            ...(!went && reason.success ? { reason: reason.data } : {}),
          };
        });
    });
    return [...sent, ...missed];
  }

  /** The configured reminders that did not go; one whose email went on a later try is left out. */
  private async missedReminders(
    tx: TxClient,
    businessId: string,
    appointmentId: string,
    metadata: readonly unknown[],
  ): Promise<SentNotice[]> {
    const missed = metadata.flatMap((value) => {
      const m = value as {
        channel: SentNotice['channel'];
        offsetMinutes: number;
        startsAt: string;
        sentAt: string;
        reason: unknown;
      };
      const reason = AppointmentNoticeReason.safeParse(m.reason);
      return reason.success
        ? [
            {
              ...m,
              reason: reason.data,
              key: reminderKey(appointmentId, m.offsetMinutes, m.startsAt),
            },
          ]
        : [];
    });
    const retried = missed.filter((m) => m.channel === 'EMAIL' && m.reason === 'NOT_ACCEPTED');
    const went = retried.length
      ? await tx.notificationDelivery.findMany({
          where: {
            businessId,
            channel: 'EMAIL',
            status: { in: ['SENT', 'DELIVERED', 'BOUNCED'] },
            notification: { eventKey: { in: retried.map((m) => m.key) } },
          },
          select: { notification: { select: { eventKey: true } } },
        })
      : [];
    const later = new Set(went.map((d) => d.notification.eventKey));
    return missed
      .filter((m) => !(retried.includes(m) && later.has(m.key)))
      .map((m) => ({
        at: m.sentAt,
        kind: 'REMINDER',
        channel: m.channel,
        status: 'FAILED',
        reason: m.reason,
        offsetMinutes: m.offsetMinutes,
      }));
  }

  /** R09: the latest automatic intake send outcome, stored as a reason code only. */
  async intakeWarning(
    tx: TxClient,
    businessId: string,
    appointment: { id: string; createdAt: Date },
  ): Promise<AppointmentRecord['intakeWarning']> {
    const row = await tx.auditLog.findFirst({
      where: {
        businessId,
        entityType: 'appointment',
        entityId: appointment.id,
        action: 'appointment.intake_not_sent',
        createdAt: { gte: new Date(appointment.createdAt.getTime() - HISTORY_CLOCK_SLACK_MS) },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { metadata: true },
    });
    const reason = (row?.metadata as { reason?: unknown } | null)?.reason;
    return [
      'LEAD_APPOINTMENT',
      'NOT_SCHEDULED',
      'ALREADY_SENT',
      'PORTAL_UNAVAILABLE',
      'FORM_ALREADY_OPEN',
      'FORM_NOT_PUBLISHED',
      'APPOINTMENT_MISMATCH',
      'NOT_FOUND',
      'SEND_FAILED',
    ].includes(reason as string)
      ? (reason as NonNullable<AppointmentRecord['intakeWarning']>)
      : null;
  }

  /** The appointment's changes, oldest first, with the names of who acted and of staff. */
  async events(
    tx: TxClient,
    businessId: string,
    appointment: AppointmentRow,
  ): Promise<AppointmentEvent[]> {
    const rows = await tx.auditLog.findMany({
      where: {
        businessId,
        // audit_logs is indexed on (business_id, created_at) only; every history row is written
        // after the appointment's own insert, so this keeps the scan to the rows since then (a
        // minute earlier, in case another API task's clock is a little behind).
        createdAt: { gte: new Date(appointment.createdAt.getTime() - HISTORY_CLOCK_SLACK_MS) },
        entityType: 'appointment',
        entityId: appointment.id,
        action: { in: HISTORY_AUDIT_ACTIONS },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { action: true, createdAt: true, actorUserId: true, metadata: true },
    });
    const ids = historyUserIds(rows);
    // Row-level security shows only users linked to this firm (its members and client logins).
    const users =
      ids.actors.length === 0
        ? []
        : await tx.user.findMany({
            where: { id: { in: ids.actors } },
            select: { id: true, name: true },
          });
    return historyEvents(
      rows,
      {
        users: new Map(users.map((u) => [u.id, u.name])),
        members: await memberNames(tx, businessId, ids.staff),
        clientName: clientOrLeadName(appointment),
      },
      appointment.cancelReason,
    );
  }
}
