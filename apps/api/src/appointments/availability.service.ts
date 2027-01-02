import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type Availability,
  type BlockConflict,
  type BlockConflictsQuery,
  type BlockedTime,
  type BlockedTimesQuery,
  busyRanges,
  type CreateBlockedTimeRequest,
  type FreeSlotsBlockResult,
  freeRanges,
  type MemberAvailability,
  type MemberRef,
  type SetMeetingLinkRequest,
  type SetWorkingHoursRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier, type NotifyEventInput } from '../notifications/notifier.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { timeOfDayToDb } from './calendar.js';
import {
  activeMember,
  activeMembers,
  type FirmActor,
  firmTimeZone,
  memberNames,
  workingHours,
} from './calendar-data.js';
import { lockForBlock, retryWhenBusy, tryLock, workingHoursLockKey } from './calendar-locks.js';
import { errors } from './errors.js';
import { linkOf, MEETING_LINKS, type MeetingLinkStore } from './meeting-links.js';
import { clientOrLeadName } from './appointment-party.js';

type BlocksQuery = z.output<typeof BlockedTimesQuery>;
type BlockBody = z.output<typeof CreateBlockedTimeRequest>;
type ConflictsQuery = z.output<typeof BlockConflictsQuery>;
type HoursBody = z.output<typeof SetWorkingHoursRequest>;
type LinkBody = z.output<typeof SetMeetingLinkRequest>;

const blockSelect = {
  id: true,
  userId: true,
  startsAt: true,
  endsAt: true,
  reason: true,
  createdByUserId: true,
} satisfies Prisma.BlockedTimeSelect;

type BlockRow = Prisma.BlockedTimeGetPayload<{ select: typeof blockSelect }>;

function toBlockedTime(row: BlockRow, names: ReadonlyMap<string, string>): BlockedTime {
  const name = (userId: string) => names.get(userId) ?? 'Former member';
  return {
    id: row.id,
    member: row.userId ? { userId: row.userId, name: name(row.userId) } : null,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    reason: row.reason,
    createdBy: row.createdByUserId
      ? { userId: row.createdByUserId, name: name(row.createdByUserId) }
      : null,
  };
}

/**
 * Blocks that have not ended, per calendar (one member's, or the whole firm's): above it a new
 * block is 409 BLOCK_LIMIT, so free-slot work stays bounded (#102 review). Mutable for tests only.
 */
export const BLOCK_LIMITS = { perCalendar: 200 };

/** Owner and Admin change anyone's; Staff only their own (a whole-firm block is a manager's). */
const canChange = (actor: FirmActor, userId: string | null): boolean =>
  actor.role !== 'STAFF' || userId?.toLowerCase() === actor.userId.toLowerCase();

function mayChange(actor: FirmActor, userId: string | null): void {
  if (!canChange(actor, userId)) throw errors.forbidden();
}

/** Staff blocking their own time say why (Octavia's Availability guide, items 6 and 9). */
function needsReason(actor: FirmActor, body: BlockBody): void {
  if (actor.role === 'STAFF' && !body.reason) throw errors.reasonRequired();
}

/** The most members one notice names (the notifier's limit). */
const TOLD_AT_ONCE = 20;

/** Scheduled appointments overlapping [startsAt, endsAt): one member's, or anyone's (null). */
const scheduledIn = (userId: string | null, startsAt: Date, endsAt: Date) => ({
  status: 'SCHEDULED' as const,
  startsAt: { lt: endsAt },
  endsAt: { gt: startsAt },
  ...(userId ? { staffUserId: userId } : {}),
});

/** The appointments a block would cover, with who they are with, in time order. */
async function scheduledConflicts(
  tx: TxClient,
  businessId: string,
  userId: string | null,
  startsAt: Date,
  endsAt: Date,
): Promise<BlockConflict[]> {
  const rows = await tx.appointment.findMany({
    where: { businessId, ...scheduledIn(userId, startsAt, endsAt) },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      staffUserId: true,
      client: { select: { displayName: true } },
      // P4-1: a lead's own appointment is named by its lead.
      lead: { select: { firstName: true, lastName: true } },
    },
  });
  const names = await memberNames(tx, businessId, [...new Set(rows.map((r) => r.staffUserId))]);
  return rows.map((r) => ({
    id: r.id,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    member: { userId: r.staffUserId, name: names.get(r.staffUserId) ?? 'Former member' },
    clientName: clientOrLeadName(r),
  }));
}

/** One block row, within the calendar's limit of open blocks. */
async function insertBlock(
  tx: TxClient,
  businessId: string,
  actor: FirmActor,
  block: { userId: string | null; startsAt: Date; endsAt: Date; reason: string | null },
): Promise<BlockRow> {
  const open = await tx.blockedTime.count({
    where: { businessId, userId: block.userId, endsAt: { gt: new Date() } },
  });
  if (open >= BLOCK_LIMITS.perCalendar) throw errors.blockLimit();
  return tx.blockedTime.create({
    data: { businessId, ...block, createdByUserId: actor.userId },
    select: blockSelect,
  });
}

/**
 * Working hours and blocked time (contract in packages/types/src/appointments). Owner and Admin
 * read and change anyone's and whole-firm blocks, Staff their own (AV-19; a member given Manage on
 * Appointments reads everyone's). A block
 * may not cover a scheduled appointment (409 BLOCKS_APPOINTMENT). Changes are audited with ids
 * and times only, never the reason's text.
 */
@Injectable()
export class AvailabilityService {
  private readonly logger = new Logger('Availability');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    @Inject(MEETING_LINKS) private readonly links: MeetingLinkStore,
    private readonly grants: PermissionGrantsService,
    private readonly notifier: Notifier,
  ) {}

  /** AV-19: whose availability this person reads: everyone's, or their own. */
  async readsAll(tenant: TenantContext, actor: FirmActor): Promise<boolean> {
    if (actor.role !== 'STAFF') return true;
    if (tenant.kind !== 'staff') return false;
    return (
      (await this.grants.memberCell(tenant.businessId, actor.userId, 'APPOINTMENTS', 'MANAGE')) ??
      (await this.grants.canTenant(tenant, 'APPOINTMENTS', 'MANAGE'))
    );
  }

  /** One transaction in the firm's scope, tried again while a lock it needs is busy. */
  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return retryWhenBusy(() => this.database.withScope({ kind: 'business', businessId }, fn));
  }

  /**
   * Every member's week and link, or only the actor's own (`readsAll`). A colleague's link comes
   * only to who may change it; the others see that one is set.
   */
  async get(businessId: string, actor: FirmActor, all: boolean): Promise<Availability> {
    return this.inFirm(businessId, async (tx) => {
      const members = (await activeMembers(tx, businessId)).filter(
        (m) => all || m.userId === actor.userId,
      );
      const userIds = members.map((m) => m.userId);
      const hours = await workingHours(tx, businessId, userIds);
      const links = await this.links.get(tx, businessId, userIds);
      return {
        timezone: await firmTimeZone(tx, businessId),
        members: members.map((member) => {
          const link = links.get(member.userId) ?? null;
          const hidden = link !== null && !canChange(actor, member.userId);
          return {
            member,
            hours: hours.get(member.userId) ?? [],
            meetingUrl: hidden ? null : link,
            ...(hidden ? { meetingUrlHidden: true } : {}),
          };
        }),
      };
    });
  }

  /** Replaces the member's whole week. Owner and Admin only: Staff hours are read-only. */
  async setWorkingHours(
    businessId: string,
    actor: FirmActor,
    userId: string,
    body: HoursBody,
  ): Promise<MemberAvailability> {
    mayChange(actor, userId);
    if (actor.role === 'STAFF') throw errors.hoursReadOnly();
    const result = await this.inFirm(businessId, async (tx) => {
      const member = await activeMember(tx, businessId, userId);
      // Two replacements at once must not leave the union of both weeks.
      await tryLock(tx, workingHoursLockKey(businessId, userId));
      await tx.workingHours.deleteMany({ where: { businessId, userId } });
      if (body.hours.length > 0) {
        await tx.workingHours.createMany({
          data: body.hours.map((h) => ({
            businessId,
            userId,
            weekday: h.weekday,
            startsAt: timeOfDayToDb(h.startsAt),
            endsAt: timeOfDayToDb(h.endsAt),
          })),
        });
      }
      return this.memberAvailability(tx, businessId, member);
    });
    await this.audit.log(
      'working_hours.set',
      { type: 'working_hours', id: userId },
      { ranges: result.hours.length },
    );
    return result;
  }

  /**
   * Sets or clears (null) the member's default meeting link, under the same rule as their working
   * hours. Existing appointments keep their details. Audited as set or cleared only, never the link.
   */
  async setMeetingLink(
    businessId: string,
    actor: FirmActor,
    userId: string,
    body: LinkBody,
  ): Promise<MemberAvailability> {
    mayChange(actor, userId);
    const result = await this.inFirm(businessId, async (tx) => {
      const member = await activeMember(tx, businessId, userId);
      await this.links.set(tx, businessId, member.userId, body.meetingUrl);
      return this.memberAvailability(tx, businessId, member);
    });
    await this.audit.log(
      'meeting_link.set',
      { type: 'meeting_link', id: userId },
      { userId, set: body.meetingUrl !== null },
    );
    return result;
  }

  private async memberAvailability(
    tx: TxClient,
    businessId: string,
    member: MemberRef,
  ): Promise<MemberAvailability> {
    const hours = await workingHours(tx, businessId, [member.userId]);
    return {
      member,
      hours: hours.get(member.userId) ?? [],
      meetingUrl: await linkOf(this.links, tx, businessId, member.userId),
    };
  }

  /**
   * Blocks touching [from, to); with `userId`, that member's and the whole firm's. AV-19: without
   * `readsAll`, the actor's own and the whole firm's, whoever they ask for: a colleague's reason is
   * not theirs to read.
   */
  async blockedTimes(
    businessId: string,
    actor: FirmActor,
    all: boolean,
    q: BlocksQuery,
  ): Promise<BlockedTime[]> {
    const userId = all ? q.userId : actor.userId;
    return this.inFirm(businessId, async (tx) => {
      const rows = await tx.blockedTime.findMany({
        where: {
          businessId,
          startsAt: { lt: new Date(q.to) },
          endsAt: { gt: new Date(q.from) },
          ...(userId ? { OR: [{ userId }, { userId: null }] } : {}),
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        select: blockSelect,
      });
      const names = await memberNames(
        tx,
        businessId,
        rows.flatMap((r) => [r.userId, r.createdByUserId]).filter((id): id is string => !!id),
      );
      return rows.map((r) => toBlockedTime(r, names));
    });
  }

  async block(businessId: string, actor: FirmActor, body: BlockBody): Promise<BlockedTime> {
    mayChange(actor, body.userId);
    needsReason(actor, body);
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    const row = await this.inFirm(businessId, async (tx) => {
      if (body.userId) await activeMember(tx, businessId, body.userId);
      // Bookings for this member (or, for a whole-firm block, any booking) hold the same key
      // shared, so a booking and a block can never both pass their checks (calendar-locks.ts).
      await lockForBlock(tx, businessId, body.userId);
      const covered = await tx.appointment.findFirst({
        where: { businessId, ...scheduledIn(body.userId, startsAt, endsAt) },
        select: { id: true },
      });
      if (covered) throw errors.blocksAppointment();
      const created = await insertBlock(tx, businessId, actor, {
        userId: body.userId,
        startsAt,
        endsAt,
        reason: body.reason ?? null,
      });
      const ids = [created.userId, created.createdByUserId].filter((id): id is string => !!id);
      return toBlockedTime(created, await memberNames(tx, businessId, ids));
    });
    await this.auditCreated(row, false);
    await this.tellBlocked(businessId, actor, row.member?.userId ?? null, [row.id]);
    return row;
  }

  /**
   * The scheduled appointments a block over [startsAt, endsAt) would cover: one member's, or
   * anyone's for a whole-firm block (Octavia's Availability guide, items 8 and 10).
   */
  async blockConflicts(
    businessId: string,
    actor: FirmActor,
    q: ConflictsQuery,
  ): Promise<BlockConflict[]> {
    const userId = q.userId ?? null;
    mayChange(actor, userId);
    return this.inFirm(businessId, async (tx) => {
      if (userId) await activeMember(tx, businessId, userId);
      return scheduledConflicts(tx, businessId, userId, new Date(q.startsAt), new Date(q.endsAt));
    });
  }

  /**
   * "Block available slots only" (guide item 8): the block is saved around the scheduled
   * appointments it would cover, which stay as they are. A whole-firm block becomes whole-firm
   * blocks where nobody is booked, and each member's own blocks inside the busy windows.
   */
  async blockFreeSlots(
    businessId: string,
    actor: FirmActor,
    body: BlockBody,
  ): Promise<FreeSlotsBlockResult> {
    mayChange(actor, body.userId);
    needsReason(actor, body);
    const range = {
      startsAt: new Date(body.startsAt).toISOString(),
      endsAt: new Date(body.endsAt).toISOString(),
    };
    const result = await this.inFirm(businessId, async (tx) => {
      if (body.userId) await activeMember(tx, businessId, body.userId);
      await lockForBlock(tx, businessId, body.userId);
      const kept = await scheduledConflicts(
        tx,
        businessId,
        body.userId,
        new Date(range.startsAt),
        new Date(range.endsAt),
      );
      const pieces = freeRanges(range, kept).map((r) => ({ ...r, userId: body.userId }));
      if (body.userId === null) {
        const members = await activeMembers(tx, businessId);
        for (const window of busyRanges(range, kept)) {
          for (const m of members) {
            const theirs = kept.filter((k) => k.member.userId === m.userId);
            for (const r of freeRanges(window, theirs)) pieces.push({ ...r, userId: m.userId });
          }
        }
      }
      if (pieces.length === 0) throw errors.nothingFree();
      const rows: BlockRow[] = [];
      for (const p of pieces) {
        rows.push(
          await insertBlock(tx, businessId, actor, {
            userId: p.userId,
            startsAt: new Date(p.startsAt),
            endsAt: new Date(p.endsAt),
            reason: body.reason ?? null,
          }),
        );
      }
      const ids = rows.flatMap((r) => [r.userId, r.createdByUserId]);
      const names = await memberNames(
        tx,
        businessId,
        [...new Set(ids)].filter((id): id is string => !!id),
      );
      return { items: rows.map((r) => toBlockedTime(r, names)), kept };
    });
    for (const row of result.items) await this.auditCreated(row, true);
    // One notice each, about the whole time asked for: the pieces are only where it was free.
    await this.tellBlocked(
      businessId,
      actor,
      body.userId,
      result.items.slice(0, 1).map((row) => row.id),
      result.kept.length > 0
        ? {
            startsAt: new Date(range.startsAt),
            endsAt: new Date(range.endsAt),
            wholeFirm: body.userId === null,
          }
        : undefined,
    );
    return result;
  }

  /**
   * AV-12: a bell item for whoever each new block (or time off) touches, never the one who made it:
   * the member whose time it is (`userId`), or every active member for the whole firm (null). A
   * member blocking their own time tells the Owners and Admins. `asked`: the time a block saved in
   * pieces was for. The block is saved already, so a failed notice is logged.
   */
  async tellBlocked(
    businessId: string,
    actor: FirmActor,
    userId: string | null,
    blockIds: readonly string[],
    asked?: NotifyEventInput['asked'],
  ): Promise<void> {
    if (!blockIds.length) return;
    try {
      const members = await this.inFirm(businessId, (tx) =>
        tx.membership.findMany({
          where: { businessId, status: 'ACTIVE' },
          select: { userId: true, role: true },
        }),
      );
      const managers = members.filter((m) => m.role === 'OWNER' || m.role === 'ADMIN');
      const whose = userId?.toLowerCase();
      const to = (
        whose === undefined
          ? members.map((m) => m.userId)
          : whose === actor.userId
            ? managers.map((m) => m.userId)
            : [whose]
      ).filter((id) => id !== actor.userId);
      for (const id of blockIds)
        for (let i = 0; i < to.length; i += TOLD_AT_ONCE)
          await this.notifier.notify({
            businessId,
            event: 'blocked-time.created',
            recordId: id,
            actorUserId: actor.userId,
            toUserIds: to.slice(i, i + TOLD_AT_ONCE),
            eventKey: `blocked-time.created:${id}`,
            ...(asked ? { asked } : {}),
          });
    } catch (error) {
      this.logger.warn(`blocked-time.created not sent (${errorName(error)})`);
    }
  }

  private async auditCreated(row: BlockedTime, freeSlots: boolean): Promise<void> {
    await this.audit.log(
      'blocked_time.created',
      { type: 'blocked_time', id: row.id },
      {
        userId: row.member?.userId ?? null,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        reasonGiven: row.reason !== null,
        ...(freeSlots ? { freeSlots } : {}),
      },
    );
  }

  async unblock(businessId: string, actor: FirmActor, id: string): Promise<{ ok: true }> {
    const row = await this.inFirm(businessId, async (tx) => {
      // Locked first: of two deletes at once, the second waits, then finds nothing (404).
      await tx.$executeRaw`
        SELECT 1 FROM blocked_times
        WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      const found = await tx.blockedTime.findFirst({
        where: { businessId, id },
        select: { id: true, userId: true, startsAt: true, endsAt: true },
      });
      if (!found) throw errors.notFound();
      mayChange(actor, found.userId);
      await tx.blockedTime.deleteMany({ where: { businessId, id } });
      return found;
    });
    await this.audit.log(
      'blocked_time.deleted',
      { type: 'blocked_time', id },
      {
        userId: row.userId,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
      },
    );
    return { ok: true };
  }
}
