import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type AgendaPage,
  type AgendaQuery,
  type AppointmentContact,
  type AppointmentRecord,
  type AppointmentsSummary,
  type AppointmentsSummaryQuery,
  type ContactSearchQuery,
  type SchedulingOptions,
  TextsStoppedReason,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { PreferenceSource } from '../notify/preferences.js';
import { AppointmentHistory } from './appointment-history.service.js';
import { reachesLead } from './appointment-party.js';
import { DAY, zonedDate, zonedInstant } from './calendar.js';
import { activeMembers, type FirmActor, firmTimeZone, inFullWhere } from './calendar-data.js';
import { errors } from './errors.js';
import { MEETING_LINKS, type MeetingLinkStore } from './meeting-links.js';
import { findSchedulingRow, schedulingSelect, toEntry, toRecord } from './scheduling-data.js';
import {
  colorHex,
  decodeCursor,
  displayStatusWhere,
  encodeCursor,
  methodOf,
  monthOf,
  monthSpan,
  typeMethods,
} from './scheduling-map.js';

type SummaryQ = z.output<typeof AppointmentsSummaryQuery>;
type AgendaQ = z.output<typeof AgendaQuery>;
type ContactQ = z.output<typeof ContactSearchQuery>;

/** Providers of a connected video integration, as the Integrations catalog names them. */
const VIDEO_PROVIDERS = {
  zoom: 'ZOOM',
  microsoft_teams: 'TEAMS',
  teams: 'TEAMS',
  google_meet: 'GOOGLE_MEET',
} as const;

/** "CL-10001" or "10001": the client number a contact search can also find. */
const CLIENT_NUMBER = /^(?:cl-?)?(\d{1,9})$/i;

/**
 * The Appointments workspace's reads (contract in packages/types/src/appointments/scheduling.ts):
 * the overview's KPIs, the calendar / list / today agenda, the form's options, the contact search
 * and one appointment's record. R12's visibility rule holds everywhere: Owner and Admin see
 * every appointment; Staff see their own and their assigned clients' in full and the rest as
 * Busy, and get 404 for anything else about those. Every read is audited with counts and ids
 * only, never the search text.
 */

/**
 * A-X07 (B21): the clients among `clientIds` whose texts are stopped at this firm
 * (communication_consents, SMS), and why.
 */
async function textsStoppedOf(
  tx: TxClient,
  businessId: string,
  clientIds: readonly string[],
): Promise<Map<string, TextsStoppedReason>> {
  if (clientIds.length === 0) return new Map();
  const rows = await tx.communicationConsent.findMany({
    where: {
      businessId,
      channel: 'SMS',
      clientId: { in: [...clientIds] },
      status: { in: [...TextsStoppedReason.options] },
    },
    select: { clientId: true, status: true },
  });
  return new Map(
    rows.flatMap((r) => {
      const reason = TextsStoppedReason.safeParse(r.status);
      return r.clientId && reason.success ? [[r.clientId, reason.data] as const] : [];
    }),
  );
}
const withTextsStopped = (stopped: Map<string, TextsStoppedReason>, clientId: string) => {
  const reason = stopped.get(clientId);
  return reason ? { textsStopped: reason } : {};
};

@Injectable()
export class SchedulingReadService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly history: AppointmentHistory,
    @Inject(MEETING_LINKS) private readonly links: MeetingLinkStore,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  async summary(businessId: string, actor: FirmActor, q: SummaryQ): Promise<AppointmentsSummary> {
    const result = await this.inFirm(businessId, async (tx) => {
      const timeZone = await firmTimeZone(tx, businessId);
      const month = q.month ?? monthOf(zonedDate(timeZone, Date.now()));
      const span = monthSpan(month);
      const between = (from: string, to: string): Prisma.AppointmentWhereInput => ({
        startsAt: {
          gte: new Date(zonedInstant(timeZone, from, 0)),
          lt: new Date(zonedInstant(timeZone, to, 0)),
        },
      });
      const visible = inFullWhere(actor);
      const count = (when: Prisma.AppointmentWhereInput, period: 'this' | 'last') =>
        tx.appointment.count({
          where: {
            AND: [
              { businessId },
              visible,
              period === 'this'
                ? between(span.first, span.next)
                : between(span.previous, span.first),
              when,
            ],
          },
        });
      const pair = async (when: Prisma.AppointmentWhereInput) => {
        // One after the other: a transaction runs its queries on one connection.
        const value = await count(when, 'this');
        const previous = await count(when, 'last');
        return { value, previous };
      };
      const now = new Date();
      const upcoming = await tx.appointment.count({
        where: {
          AND: [
            { businessId },
            visible,
            {
              status: 'SCHEDULED',
              startsAt: { gte: now, lt: new Date(now.getTime() + 7 * DAY) },
            },
          ],
        },
      });
      const total = await pair({});
      const completed = await pair({ status: 'COMPLETED' });
      const noShows = await pair({ status: 'NO_SHOW' });
      const canceled = await pair({ status: 'CANCELLED' });
      return { month, total, upcoming, completed, noShows, canceled } satisfies AppointmentsSummary;
    });
    await this.audit.log(
      'appointments.summary_viewed',
      { type: 'appointment' },
      {
        month: result.month,
      },
    );
    return result;
  }

  async agenda(businessId: string, actor: FirmActor, q: AgendaQ): Promise<AgendaPage> {
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cursor) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Use the cursor as sent',
      });
    }
    const page = await this.inFirm(businessId, async (tx) => {
      if (q.clientId && actor.role === 'STAFF') {
        // So a Busy entry can never be traced to a client.
        const assigned = await tx.client.findFirst({
          where: { businessId, id: q.clientId, assignedUserId: actor.userId },
          select: { id: true },
        });
        if (!assigned) throw errors.notFound();
      }
      const search = q.search?.trim();
      const term = search ? { contains: search, mode: 'insensitive' as const } : null;
      const and: Prisma.AppointmentWhereInput[] = [
        { businessId },
        { startsAt: { lt: new Date(q.to) }, endsAt: { gt: new Date(q.from) } },
      ];
      if (q.staffUserId) and.push({ staffUserId: q.staffUserId });
      if (q.clientId) and.push({ clientId: q.clientId });
      // Advisory B5: a service kind, by the appointment's service or its engagement's.
      if (q.serviceKind) {
        and.push({
          OR: [
            { service: { kind: q.serviceKind } },
            { engagement: { service: { kind: q.serviceKind } } },
          ],
        });
      }
      if (q.status) and.push(displayStatusWhere(q.status));
      if (term) {
        // Staff search only what they see in full: a match on a name must not reveal who is
        // behind a Busy entry.
        and.push(inFullWhere(actor));
        and.push({
          OR: [
            { client: { displayName: term } },
            { client: { email: term } },
            { client: { phone: term } },
            { client: { profile: { businessName: term } } },
            // P4-1: a lead's own appointment, by its lead.
            { clientId: null, lead: { firstName: term } },
            { clientId: null, lead: { lastName: term } },
            { clientId: null, lead: { email: term } },
            { clientId: null, lead: { phone: term } },
            { clientId: null, lead: { businessName: term } },
            { service: { name: term } },
            { type: { name: term } },
            { staff: { user: { name: term } } },
          ],
        });
      }
      if (cursor) {
        const at = new Date(cursor.startsAt);
        and.push({ OR: [{ startsAt: { gt: at } }, { startsAt: at, id: { gt: cursor.id } }] });
      }
      const rows = await tx.appointment.findMany({
        where: { AND: and },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
        select: schedulingSelect,
      });
      return { rows, timeZone: await firmTimeZone(tx, businessId) };
    });
    const more = page.rows.length > q.limit;
    const rows = more ? page.rows.slice(0, q.limit) : page.rows;
    const last = rows.at(-1);
    const items = rows.map((row) => toEntry(actor, row));
    await this.audit.log(
      'appointments.listed',
      { type: 'appointment' },
      { count: items.length, busy: items.filter((i) => i.restricted).length, view: 'agenda' },
    );
    return {
      timezone: page.timeZone,
      items,
      nextCursor:
        more && last ? encodeCursor({ startsAt: last.startsAt.toISOString(), id: last.id }) : null,
    };
  }

  async options(businessId: string): Promise<SchedulingOptions> {
    return this.inFirm(businessId, async (tx) => {
      const types = await tx.appointmentType.findMany({
        where: { businessId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          durationMinutes: true,
          color: true,
          serviceId: true,
          locationKind: true,
          meetingMethods: true,
          requiredIntakeTemplateId: true,
        },
      });
      const services = await tx.service.findMany({
        where: { businessId, archivedAt: null, status: 'ACTIVE' },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        // Advisory A-04/A-10: the kind lets a workspace preselect its kind of meeting.
        select: { id: true, name: true, kind: true },
      });
      // Only ACTIVE locations take new bookings (Settings > Locations: an inactive one keeps its
      // appointments but is offered no more).
      const offices = await tx.firmOffice.findMany({
        where: { businessId, archivedAt: null, status: 'ACTIVE' },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true },
      });
      const rooms = await tx.firmRoom.findMany({
        where: { businessId, archivedAt: null, office: { archivedAt: null, status: 'ACTIVE' } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, officeId: true },
      });
      // Review 2 (A2): live items, any office's or an active office's own.
      const equipment = await tx.firmEquipment.findMany({
        where: {
          businessId,
          archivedAt: null,
          OR: [{ officeId: null }, { office: { archivedAt: null, status: 'ACTIVE' } }],
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, officeId: true },
      });
      const messages = await tx.messageSettings.findUnique({
        where: { businessId },
        select: { smsEnabled: true, portalEnabled: true },
      });
      const video = await tx.integrationConnection.findFirst({
        where: {
          businessId,
          provider: { in: Object.keys(VIDEO_PROVIDERS) },
          status: 'CONNECTED',
          disconnectedAt: null,
        },
        orderBy: { connectedAt: 'asc' },
        select: { provider: true },
      });
      // Review 2 (row 9): the forms Send Intake Form Before Appointment offers: live, published.
      const templates = await tx.intakeTemplate.findMany({
        where: { businessId, archivedAt: null, forms: { some: { status: 'PUBLISHED' } } },
        select: {
          id: true,
          serviceId: true,
          serviceDefault: true,
          forms: {
            where: { status: 'PUBLISHED' },
            orderBy: { version: 'desc' },
            take: 1,
            select: { title: true },
          },
        },
      });
      const intakeForms = templates
        .map((t) => ({
          id: t.id,
          name: t.forms[0]?.title ?? '',
          serviceId: t.serviceId,
          serviceDefault: t.serviceDefault,
        }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      const staff = await activeMembers(tx, businessId);
      const links = await this.links.get(
        tx,
        businessId,
        staff.map((m) => m.userId),
      );
      return {
        timezone: await firmTimeZone(tx, businessId),
        types: types.map((t) => ({
          id: t.id,
          name: t.name,
          durationMinutes: t.durationMinutes,
          color: colorHex(t.color),
          serviceId: t.serviceId,
          methods: typeMethods(t).map(methodOf),
          requiredIntakeFormId: t.requiredIntakeTemplateId,
        })),
        services,
        intakeForms,
        staff,
        offices,
        rooms,
        equipment,
        // No row means the column defaults (SMS off, portal on).
        smsEnabled: messages?.smsEnabled ?? false,
        portalEnabled: messages?.portalEnabled ?? true,
        videoProvider: video
          ? VIDEO_PROVIDERS[video.provider as keyof typeof VIDEO_PROVIDERS]
          : null,
        // Advisory B11: whose link Generate can use; ids only, never a link.
        meetingLinkStaff: staff.filter((m) => links.get(m.userId)).map((m) => m.userId),
      };
    });
  }

  /** Clients the member may see (Staff: their assigned clients), by name, email, phone or number. */
  async contacts(
    businessId: string,
    actor: FirmActor,
    q: ContactQ,
  ): Promise<{ items: AppointmentContact[] }> {
    const found = await this.inFirm(businessId, async (tx) => {
      const search = q.search.trim();
      if (!search) return [];
      const term = { contains: search, mode: 'insensitive' as const };
      const number = CLIENT_NUMBER.exec(search);
      const rows = await tx.client.findMany({
        where: {
          businessId,
          archivedAt: null,
          ...(actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {}),
          OR: [
            { displayName: term },
            { email: term },
            { phone: term },
            { profile: { businessName: term } },
            ...(number?.[1] ? [{ clientNumber: Number(number[1]) }] : []),
          ],
        },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: q.limit,
        select: {
          id: true,
          displayName: true,
          email: true,
          phone: true,
          accountType: true,
          profile: { select: { businessName: true } },
          // Review 2 (B9): the portal logins, for Show client instructions in.
          accounts: {
            where: { status: 'ACTIVE' },
            orderBy: [{ portalRole: 'asc' }, { id: 'asc' }],
            select: { id: true, portalRole: true },
          },
        },
      });
      const stopped = await textsStoppedOf(
        tx,
        businessId,
        rows.map((c) => c.id),
      );
      return rows.map((c) => ({
        contact: {
          kind: 'CLIENT',
          id: c.id,
          name: c.displayName,
          businessName:
            c.profile?.businessName ?? (c.accountType === 'BUSINESS' ? c.displayName : null),
          email: c.email,
          phone: c.phone,
          clientType: c.accountType,
          portal: c.accounts.length > 0,
          ...withTextsStopped(stopped, c.id),
        } satisfies AppointmentContact,
        primary: c.accounts.find((a) => a.portalRole === 'PRIMARY')?.id ?? null,
      }));
    });
    // Review 2 (B9): agreed to appointment texts: the primary login's SMS choice (and its texts
    // not stopped), as a Text reminder asks.
    const preferences = new PreferenceSource(this.database);
    const contacts: AppointmentContact[] = [];
    for (const { contact, primary } of found) {
      const textOptIn = primary
        ? await preferences.allows(businessId, { clientAccountId: primary }, 'APPOINTMENTS', 'sms')
        : false;
      contacts.push({ ...contact, textOptIn });
    }
    await this.audit.log(
      'appointment_contacts.searched',
      { type: 'client' },
      {
        count: contacts.length,
      },
    );
    return { items: contacts };
  }

  async record(businessId: string, actor: FirmActor, id: string): Promise<AppointmentRecord> {
    const record = await this.inFirm(businessId, async (tx) => {
      const row = await findSchedulingRow(tx, businessId, actor, id);
      if (!row) throw errors.notFound();
      const record = toRecord(
        row,
        await firmTimeZone(tx, businessId),
        await this.history.events(tx, businessId, row),
        await this.history.sentNotices(tx, businessId, row),
        await this.history.intakeWarning(tx, businessId, row),
      );
      // P4-2: whether this member may convert the lead (Convert to New client when completing).
      if (record.contact.kind === 'LEAD' && row.lead)
        return {
          ...record,
          contact: { ...record.contact, leadReach: reachesLead(actor, row.lead) },
        };
      // A-X07: a client whose texts are stopped, so Edit offers no text reminder.
      const clientId = record.contact.kind === 'CLIENT' ? record.contact.id : null;
      const stopped = clientId ? await textsStoppedOf(tx, businessId, [clientId]) : new Map();
      return clientId && stopped.has(clientId)
        ? { ...record, contact: { ...record.contact, ...withTextsStopped(stopped, clientId) } }
        : record;
    });
    await this.audit.log('appointment.viewed', { type: 'appointment', id });
    return record;
  }
}
