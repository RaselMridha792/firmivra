import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Database, TxClient } from '@firmivra/db';
import { deviceOf } from '../admin-audit/classify.js';
import { AuditService } from '../audit/audit.service.js';
import { canonicalIp } from '../common/network.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { DATABASE } from '../database/database.module.js';

/** Login History's row: the first request of a staff session in this firm (SM4). */
export const FIRM_SESSION_STARTED = 'auth.firm_session_started';
/** SM12: a new sign-in went over the member's limit and their oldest sessions here ended. */
export const SESSION_LIMIT_SIGNED_OUT = 'staff.session_limit_signed_out';

/** lastActiveAt moves at most once a minute. */
const TOUCH_MS = 60_000;
/** SEC-4: a staff sign-in lasts at most 8 hours, and 15 minutes without activity end it. */
export const MAX_SESSION_MS = 8 * 3_600_000;
export const IDLE_MS = 15 * 60_000;
/**
 * A request the browser makes on its own (polling the bell, refreshing a list) sends this header:
 * it is checked like any other but is not activity, so it never keeps an idle session open.
 */
export const BACKGROUND_HEADER = 'x-firmivra-background';

/**
 * The row's key: a SHA-256 of the firm and the sign-in's id (Cognito `origin_jti`, locally the
 * `sid` claim), never the id or a token. With the firm in it, one sign-in has its own row in each
 * of the person's firms, and no firm's row matches another firm's.
 */
export const sessionKey = (businessId: string, session: string) =>
  createHash('sha256').update(`${businessId}:${session}`).digest('hex');

/**
 * SM12: a session that can still be used: not signed out, active in the last 15 minutes and
 * under 8 hours old (SEC-4). The session limit counts these.
 */
export const usableSessions = (now: number) => ({
  revokedAt: null,
  lastActiveAt: { gt: new Date(now - IDLE_MS) },
  createdAt: { gt: new Date(now - MAX_SESSION_MS) },
});

/** What the check reads of the member: their own rules, and when their access starts. */
const MEMBER = {
  role: true,
  staffSecurity: { select: { autoLogoutMinutes: true, disableOn: true } },
  staffProfile: { select: { accessStartsOn: true } },
} as const;

/** `at`'s day (YYYY-MM-DD) in `timeZone`. */
const dayIn = (timeZone: string, at: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(at))
    .slice(0, 10);
/** "November 20, 2026". */
const longDay = (day: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** "Chrome on macOS", up to 100 characters. */
export function deviceLabel(userAgent: string | undefined): string {
  const { browser, os } = deviceOf(userAgent ?? null);
  if (!browser && !os) return 'Unknown device';
  return `${browser ?? 'Browser'} on ${os ?? 'an unknown system'}`.slice(0, 100);
}

const revoked = () =>
  new UnauthorizedException({
    code: 'SESSION_REVOKED',
    message: 'This session was signed out. Sign in again.',
  });
const expired = () =>
  new UnauthorizedException({
    code: 'SESSION_EXPIRED',
    message: 'This session reached its 8-hour limit. Sign in again.',
  });
const idle = (minutes = IDLE_MS / 60_000) =>
  new UnauthorizedException({
    code: 'SESSION_IDLE',
    message: `You were signed out after ${minutes} minutes without activity. Sign in again.`,
  });
/** SM33: the member's access here ended on their "Disable account on" date. */
const accessEnded = (day: string) =>
  new UnauthorizedException({
    code: 'SESSION_REVOKED',
    message: `Your access to this firm ended on ${day}. Ask the firm's Owner or Admin.`,
  });
/** The member's Access Start Date has not come yet, on the firm's own calendar. */
const notStarted = (day: string) =>
  new ForbiddenException({
    code: 'ACCESS_NOT_STARTED',
    message: `Your access to this firm starts on ${longDay(day)}.`,
    details: { startsOn: day },
  });

/**
 * SM4: staff sessions per firm (staff_sessions, firm-scoped with RLS). The tenant guard calls
 * `check` on every staff request to a firm route: a session the firm ended answers 401
 * SESSION_REVOKED, and a failed lookup fails the request too (closed). Otherwise the row is
 * created on the session's first request in the firm, with an `auth.firm_session_started` audit
 * row for Login History, or its lastActiveAt moves (at most once a minute). Those writes never
 * fail the request: an error is logged and the request goes on.
 * Staff pool only: the guard never calls it for a client or a Super Admin.
 */
@Injectable()
export class StaffSessions {
  private readonly logger = new Logger(StaffSessions.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async check(
    req: Request,
    businessId: string,
    membershipId: string,
    session: string,
    authTime?: number,
  ): Promise<void> {
    const now = Date.now();
    // SEC-4: 8 hours after sign-in the session ends, whatever the activity (closed).
    if (authTime !== undefined && now - authTime * 1000 > MAX_SESSION_MS) throw expired();
    const tokenHash = sessionKey(businessId, session);
    const db = this.db.forBusiness(businessId);
    const row = await db.staffSession.findFirst({
      where: { tokenHash },
      select: {
        id: true,
        membershipId: true,
        revokedAt: true,
        lastActiveAt: true,
        member: { select: MEMBER },
      },
    });
    // Another membership's row under this key cannot be this person's session: closed.
    if (row && (row.revokedAt || row.membershipId !== membershipId)) throw revoked();
    const end = () =>
      row
        ? db.staffSession
            .updateMany({
              where: { id: row.id, revokedAt: null },
              data: { revokedAt: new Date(now) },
            })
            .catch(() => undefined)
        : Promise.resolve();
    // SM33: the member's own rules: their "Disable account on" date, and a shorter automatic
    // logout than SEC-4's (read with the session; on its first request, on their own).
    const member = row
      ? row.member
      : await db.membership.findFirst({ where: { id: membershipId }, select: MEMBER });
    const rules = member?.staffSecurity;
    if (rules?.disableOn) {
      const day = rules.disableOn.toISOString().slice(0, 10);
      // The firm's own day: a date ends access at the firm's midnight.
      if (dayIn(await this.zoneOf(businessId), now) >= day) {
        await end();
        throw accessEnded(longDay(day));
      }
    }
    // Create Staff's Access Start Date: no access before that day, and none of it for an Owner.
    const startsOn = await this.startsLater(businessId, member, now);
    if (startsOn) throw notStarted(startsOn);
    // SEC-4: 15 minutes without activity end the session here (or the member's own shorter
    // automatic logout, SM33); the row is revoked so it stays ended (the browser warns 2 minutes
    // before SEC-4's).
    const idleMs = Math.min(IDLE_MS, (rules?.autoLogoutMinutes ?? Infinity) * 60_000);
    if (row && now - row.lastActiveAt.getTime() > idleMs) {
      await end();
      throw idle(Math.round(idleMs / 60_000));
    }
    const background = req.headers?.[BACKGROUND_HEADER] === '1';
    try {
      if (!row) await this.start(req, businessId, membershipId, tokenHash);
      else if (!background && now - row.lastActiveAt.getTime() >= TOUCH_MS) {
        await this.db.forBusiness(businessId).staffSession.updateMany({
          where: { id: row.id, revokedAt: null },
          data: { lastActiveAt: new Date(now) },
        });
      }
    } catch (e) {
      this.logger.warn(
        `Staff session not recorded (${e instanceof Error ? e.constructor.name : 'error'})`,
      );
    }
  }

  /**
   * Sign-in, once the password is right: refused while every firm the person works at has them
   * starting later. One that already lets them in is enough; `check` refuses the others.
   */
  async assertStarted(userId: string): Promise<void> {
    const now = Date.now();
    const memberships = await this.db.forUser(userId).membership.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { id: true, businessId: true },
    });
    let first: string | null = null;
    for (const m of memberships) {
      const member = await this.db
        .forBusiness(m.businessId)
        .membership.findFirst({ where: { id: m.id }, select: MEMBER });
      const startsOn = await this.startsLater(m.businessId, member, now);
      if (!startsOn) return;
      if (first === null || startsOn < first) first = startsOn;
    }
    if (first) throw notStarted(first);
  }

  /** The member's Access Start Date (YYYY-MM-DD) while it is still to come; never an Owner's. */
  private async startsLater(
    businessId: string,
    member: { role: string; staffProfile: { accessStartsOn: Date | null } | null } | null,
    now: number,
  ): Promise<string | null> {
    const startsOn = member?.staffProfile?.accessStartsOn;
    if (!startsOn || member.role === 'OWNER') return null;
    const day = startsOn.toISOString().slice(0, 10);
    return dayIn(await this.zoneOf(businessId), now) < day ? day : null;
  }

  private zoneOf(businessId: string): Promise<string> {
    return this.db.withScope({ kind: 'business', businessId }, (tx) =>
      firmTimeZone(tx, businessId),
    );
  }

  /**
   * SEC-5: ends every open session of a person in each of their firms (password reset). A
   * deactivation already ends the member's sessions in that firm (staff-actions, SM4).
   */
  async revokeForUser(userId: string): Promise<number> {
    // The person's own memberships across firms (the memberships_own policy).
    const memberships = await this.db.forUser(userId).membership.findMany({
      where: { userId },
      select: { id: true, businessId: true },
    });
    let total = 0;
    // As staff.common revokeSessions does, in each firm's own scope.
    for (const m of memberships) {
      const { count } = await this.db.forBusiness(m.businessId).staffSession.updateMany({
        where: { businessId: m.businessId, membershipId: m.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      total += count;
    }
    return total;
  }

  private async start(
    req: Request,
    businessId: string,
    membershipId: string,
    tokenHash: string,
  ): Promise<void> {
    const device = deviceLabel(req.get('user-agent'));
    const ip = canonicalIp(req.ip);
    await this.db.withScope({ kind: 'business', businessId }, async (tx) => {
      // Two first requests at once: the second waits, then finds the first one's row.
      await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${tokenHash}))) AS l`;
      const made = await tx.staffSession.findFirst({
        where: { tokenHash },
        select: { id: true },
      });
      if (made) return;
      const { id } = await tx.staffSession.create({
        data: {
          businessId,
          membershipId,
          tokenHash,
          device,
          // One form per address (no ::ffff: prefix); an odd one is left out.
          ip: ip === 'unknown' ? null : ip,
        },
        select: { id: true },
      });
      // Kept on an existing row only: a new one would take the defaults (require a password
      // change) that Create Staff sets on purpose. Last Login reads this session's start (SM12).
      await tx.staffSecuritySettings.updateMany({
        where: { businessId, membershipId },
        data: { lastLoginAt: new Date() },
      });
      await this.audit.logIn(
        tx,
        FIRM_SESSION_STARTED,
        { type: 'staff_session', id },
        { membershipId, device },
        { businessId },
      );
      await this.keepToLimit(tx, businessId, membershipId, id);
    });
  }

  /**
   * SM12 (Staff Management Review 2, decision 8a): a sign-in over the member's limit (Max
   * Concurrent Sessions, or one with "Sign out other sessions on new sign-in") ends their oldest
   * sessions here that could still be used, audited as "Signed out: session limit". The limit is
   * the one saved on their security settings; a member with none saved has no limit yet.
   */
  private async keepToLimit(
    tx: TxClient,
    businessId: string,
    membershipId: string,
    newId: string,
  ): Promise<void> {
    const saved = await tx.staffSecuritySettings.findUnique({
      where: { businessId_membershipId: { businessId, membershipId } },
      select: { maxConcurrentSessions: true, signOutOtherSessions: true },
    });
    if (!saved) return;
    const limit = saved.signOutOtherSessions ? 1 : Math.max(1, saved.maxConcurrentSessions);
    const now = Date.now();
    const others = await tx.staffSession.findMany({
      where: { businessId, membershipId, id: { not: newId }, ...usableSessions(now) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    // The new session is one of the limit: the newest others keep the rest.
    const ending = others.slice(limit - 1).map((s) => s.id);
    if (!ending.length) return;
    const { count } = await tx.staffSession.updateMany({
      where: { businessId, id: { in: ending }, revokedAt: null },
      data: { revokedAt: new Date(now) },
    });
    await this.audit.logIn(
      tx,
      SESSION_LIMIT_SIGNED_OUT,
      { type: 'membership', id: membershipId },
      { sessionsRevoked: count, limit },
      { businessId },
    );
  }
}
