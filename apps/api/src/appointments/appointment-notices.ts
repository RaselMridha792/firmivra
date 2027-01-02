import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { notificationLink } from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { NOTIFY_SERVICE, type NotifyMessage, type NotifyService } from '../notify/notify.types.js';
import { firmTimeZone } from './calendar-data.js';
import { leadNotice, type LeadNoticeTemplate, noticeWords } from './notice-words.js';

export type AppointmentNotice =
  | 'appointment.booked'
  | 'appointment.changed'
  | 'appointment.reminder'
  | 'appointment.completed'
  | 'appointment.no-show';

/** Review 2 (B8): the audit action a booking's confirmation notice leaves (notice history). */
export const CONFIRMATION_SENT = 'appointment.confirmation_sent';
export const APPOINTMENT_NOTICE_SENT = 'appointment.notice_sent';

/** Who a notice reaches. */
export interface NoticeTo {
  /** The client's login that acted in the portal: the client's copy goes to it. */
  clientAccountId?: string;
  /** A1: only these of the appointment's people (its client, its attendees); all by default. */
  clientIds?: readonly string[];
  /** The changed notice is a reschedule, rather than a location or detail update. */
  noticeKind?: 'RESCHEDULE' | 'CONFIRMED';
  /**
   * Templates M03: the firm's own words for this one notice (a change or a no-show), in place of
   * the appointment's stored ones; never kept on the appointment. Written for its client, so the
   * other attendees get the standard wording.
   */
  message?: string;
}

/**
 * Tells the client about a booking or a new time through R6's NotifyService. A cancel by the
 * firm goes through the Notifier instead (`appointment.cancelled`, Appointments Review 2 P3). The
 * message goes to the login that acted in the portal, otherwise the client's primary login
 * (their notification preferences apply), otherwise the client record's email. Nothing is sent
 * for an appointment that is over or no longer scheduled. A failure never fails the change.
 * A1: each other client who attends gets their own copy the same way (their primary login, else
 * their email), with their own name only: a notice never names who else attends.
 */
@Injectable()
export class AppointmentNotices {
  private readonly logger = new Logger('AppointmentNotices');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  async send(
    template: AppointmentNotice,
    businessId: string,
    appointmentId: string,
    to: NoticeTo = {},
  ): Promise<void> {
    let messages: NotifyMessage<AppointmentNotice | LeadNoticeTemplate>[];
    try {
      messages = await this.messages(template, businessId, appointmentId, to);
    } catch {
      // Ids only (hard rule 4). The change stands; R6 owns delivery and retries.
      this.logger.warn(`Could not send ${template} for appointment ${appointmentId}`);
      return;
    }
    let delivered = false;
    for (const message of messages) {
      try {
        await this.notify.send(message);
        delivered = true;
      } catch {
        this.logger.warn(`Could not send ${template} for appointment ${appointmentId}`);
      }
    }
    // R06: sent reschedule, completion and no-show notices appear in the appointment history.
    // Keep only the row id and delivery result in the audit record.
    if (
      template === 'appointment.changed' ||
      template === 'appointment.completed' ||
      template === 'appointment.no-show'
    ) {
      const kind =
        to.noticeKind ??
        (template === 'appointment.completed'
          ? 'COMPLETED'
          : template === 'appointment.no-show'
            ? 'NO_SHOW'
            : 'UPDATE');
      try {
        await this.audit.log(
          APPOINTMENT_NOTICE_SENT,
          { type: 'appointment', id: appointmentId },
          { kind, channels: ['EMAIL'], delivered, count: messages.length },
          { businessId },
        );
      } catch {
        this.logger.warn(`Could not record ${template} history for appointment ${appointmentId}`);
      }
    }
    // Review 2 (B8): a booking's confirmation (and its request to confirm) is listed in the
    // appointment's notice history, as a reminder is. Ids and the outcome only.
    if (template === 'appointment.booked' && messages.length > 0) {
      try {
        await this.audit.log(
          CONFIRMATION_SENT,
          { type: 'appointment', id: appointmentId },
          { channels: ['EMAIL'], delivered, count: messages.length },
          { businessId },
        );
      } catch {
        // The booking stands; the audit service logged the lost row.
      }
    }
  }

  /**
   * A reminder (or any notice) now, for Send Reminder: whether it went out. False when there is
   * nothing to send (over, closed, no address) or it failed; the failure is logged by id only.
   */
  async sendNow(
    template: AppointmentNotice,
    businessId: string,
    appointmentId: string,
  ): Promise<boolean> {
    let sent = false;
    try {
      for (const message of await this.messages(template, businessId, appointmentId, {})) {
        try {
          await this.notify.send(message);
          sent = true;
        } catch {
          this.logger.warn(`Could not send ${template} for appointment ${appointmentId}`);
        }
      }
    } catch {
      this.logger.warn(`Could not send ${template} for appointment ${appointmentId}`);
    }
    // The client's or an attendee's copy went out.
    return sent;
  }

  /**
   * One message for each person reached: the client first, then each attendee. P4-1: a lead's own
   * appointment (no client yet) tells its lead instead, by email only and without the portal: the
   * confirmation and the reminder (`leadNotice`), when the lead has an email.
   */
  private messages(
    template: AppointmentNotice,
    businessId: string,
    appointmentId: string,
    to: NoticeTo,
  ): Promise<NotifyMessage<AppointmentNotice | LeadNoticeTemplate>[]> {
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      if (!to.clientIds && !to.clientAccountId) {
        const lead = await leadNotice(tx, businessId, appointmentId, template);
        if (lead) return [lead];
      }
      const a = await tx.appointment.findFirst({
        where: { businessId, id: appointmentId },
        select: {
          clientId: true,
          startsAt: true,
          timeZone: true,
          status: true,
          client: { select: { displayName: true, email: true } },
          type: { select: { name: true } },
          attendees: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { clientId: true, client: { select: { displayName: true, email: true } } },
          },
        },
      });
      if (template === 'appointment.completed') {
        if (!a || a.status !== 'COMPLETED') return [];
      } else if (template === 'appointment.no-show') {
        if (!a || a.status !== 'NO_SHOW') return [];
      } else if (!a || a.status !== 'SCHEDULED' || a.startsAt.getTime() <= Date.now()) {
        return [];
      }
      const only = to.clientIds && new Set(to.clientIds.map((id) => id.toLowerCase()));
      // P4-1: a lead's own appointment has no client to tell here (its lead is told separately).
      const people = [
        ...(a.clientId && a.client
          ? [{ clientId: a.clientId, client: a.client, primary: true }]
          : []),
        ...a.attendees.map((x) => ({ ...x, primary: false })),
      ].filter((p) => !only || only.has(p.clientId.toLowerCase()));
      if (people.length === 0) return [];
      const firm = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true, slug: true },
      });
      const common = {
        firmName: firm.name,
        title: a.type?.name ?? 'Appointment',
        startsAt: a.startsAt,
        timeZone: a.timeZone ?? (await firmTimeZone(tx, businessId)),
        // Client Portal Review 3 R02: a notice about an upcoming appointment opens that appointment
        // (the same link as the bell); a completed or missed one has no upcoming page, so the list.
        link: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}${
          (a.status === 'SCHEDULED' &&
            notificationLink(
              { kind: 'appointment', id: appointmentId, clientId: null },
              { site: 'portal', firmSlug: firm.slug },
            )) ||
          `/${firm.slug}/appointments`
        }`,
        status: a.status,
        id: appointmentId,
        appointmentId,
        ...(to.noticeKind ? { noticeKind: to.noticeKind } : {}),
      };
      // Review 2 (B7, B9): the firm's own words and the instructions shown in email.
      const words = (attendee: boolean) =>
        noticeWords(tx, businessId, appointmentId, template, new Date(), 'EMAIL', attendee);
      const out: NotifyMessage<AppointmentNotice>[] = [];
      for (const p of people) {
        const account = await tx.clientAccount.findFirst({
          where:
            p.primary && to.clientAccountId
              ? { businessId, id: to.clientAccountId }
              : { businessId, clientId: p.clientId, portalRole: 'PRIMARY', status: 'ACTIVE' },
          select: { id: true, email: true, user: { select: { name: true } } },
        });
        const address = account?.email ?? p.client.email;
        if (!address) continue;
        out.push({
          template,
          to: address,
          businessId,
          ...(account ? { recipient: { clientAccountId: account.id } } : {}),
          // Their own name only, never another attendee's; only the client confirms it.
          data: {
            name: account?.user.name ?? p.client.displayName,
            ...common,
            ...(await words(!p.primary)),
            ...(p.primary && to.message ? { message: to.message } : {}),
          },
        });
      }
      return out;
    });
  }
}
