import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import type { MfaEnrollment, StaffMfaState } from '@firmivra/types';
import { IDENTITY_PROVIDER, type IdentityProvider } from '../auth/identity/identity-provider.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { errorName } from '../notifications/notifier.js';

/** How long an answer is used again, from the end of the check that read it. */
export const KEEP_MS = 60_000;
/** A firm's answers are never older than this, even when its checks keep being continued. */
const OLDEST_MS = 10 * 60_000;
/** Members asked about at once: the sign-in service's limit is shared with signing in itself. */
export const AT_ONCE = 2;
/** One member's answer, and the longest a screen waits for everyone's. */
const ONE_MS = 5_000;
const ALL_MS = 15_000;
/** A member's own page: the rest of it does not wait longer than this. */
const PAGE_MS = 3_000;

/** One firm's answers by login, since `startedAt`. */
type Firm = {
  startedAt: number;
  endedAt: number;
  answers: Map<string, boolean>;
  running: Promise<void> | null;
};

const unavailable = () =>
  new ServiceUnavailableException({
    code: 'MFA_CHECK_FAILED',
    message: 'Two-factor sign-in could not be checked right now. Try again.',
  });

/** `work`, or a refusal once `ms` have passed. */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Who has two-factor sign-in set up. Only the sign-in service knows it, one login at a time, so the
 * firm's own active members are asked about a few at a time and the answers are kept for a minute.
 * A check that fails is said to have failed: nothing here turns "not known" into "off".
 */
@Injectable()
export class StaffMfaService {
  private readonly logger = new Logger(StaffMfaService.name);
  private readonly firms = new Map<string, Firm>();

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(IDENTITY_PROVIDER) private readonly identity: IdentityProvider,
  ) {}

  /** Every active member with their answer; 503 MFA_CHECK_FAILED unless all of them are known. */
  async enrollment(tenant: TenantContext): Promise<MfaEnrollment> {
    const { businessId } = tenant;
    const members = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
      tx.membership.findMany({
        where: { businessId, status: 'ACTIVE' },
        select: { id: true, user: { select: { name: true, cognitoSub: true } } },
        orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
      }),
    );
    const firm = this.firm(businessId);
    const until = Date.now() + ALL_MS;
    try {
      // Someone else's check may be running: wait for it, then ask about who is still missing.
      for (;;) {
        const missing = members
          .map((m) => m.user.cognitoSub)
          .filter((sub) => !firm.answers.has(sub));
        if (!missing.length) break;
        await within(until - Date.now(), this.ask(firm, missing));
      }
    } catch (e) {
      this.logger.warn(`Two-factor state of firm ${businessId} not read (${errorName(e)})`);
      throw unavailable();
    }
    return {
      checkedAt: new Date(firm.startedAt).toISOString(),
      members: members.map((m) => ({
        id: m.id,
        name: m.user.name,
        enabled: firm.answers.get(m.user.cognitoSub) === true,
      })),
    };
  }

  /**
   * One member's state for their own page. PENDING while invited; null for a deactivated member
   * (not asked) and when the sign-in service did not answer in time.
   */
  async of(
    businessId: string,
    member: { status: string; sub: string },
  ): Promise<StaffMfaState | null> {
    if (member.status === 'INVITED') return 'PENDING';
    if (member.status !== 'ACTIVE' && member.status !== 'LOCKED') return null;
    const firm = this.firm(businessId);
    try {
      const known =
        firm.answers.get(member.sub) ??
        (await within(PAGE_MS, this.identity.mfaEnabled('STAFF', member.sub)));
      firm.answers.set(member.sub, known);
      return known ? 'ENABLED' : 'DISABLED';
    } catch (e) {
      this.logger.warn(`A member's two-factor state was not read (${errorName(e)})`);
      return null;
    }
  }

  /** After a reset: the next look asks again. */
  forget(businessId: string, sub: string): void {
    this.firms.get(businessId)?.answers.delete(sub);
  }

  /** The firm's kept answers, started over once they are too old; other firms' old ones go too. */
  private firm(businessId: string): Firm {
    const now = Date.now();
    for (const [id, f] of this.firms)
      if (!f.running && (now - f.endedAt >= KEEP_MS || now - f.startedAt >= OLDEST_MS))
        this.firms.delete(id);
    let firm = this.firms.get(businessId);
    if (!firm) {
      firm = { startedAt: now, endedAt: now, answers: new Map(), running: null };
      this.firms.set(businessId, firm);
    }
    return firm;
  }

  /**
   * The firm's one running check, or a new one for `subs`. It goes on when a screen stops waiting,
   * and keeps what it read when it fails, so trying again continues it.
   */
  private ask(firm: Firm, subs: string[]): Promise<void> {
    if (firm.running) return firm.running;
    const queue = [...subs];
    const worker = async () => {
      for (let sub = queue.shift(); sub !== undefined; sub = queue.shift()) {
        try {
          const enabled = await within(ONE_MS, this.identity.mfaEnabled('STAFF', sub));
          firm.answers.set(sub, enabled);
        } catch (e) {
          queue.length = 0;
          throw e;
        }
      }
    };
    const running = Promise.all(Array.from({ length: AT_ONCE }, worker))
      .then(() => undefined)
      .finally(() => {
        firm.running = null;
        firm.endedAt = Date.now();
      });
    // Nobody may be waiting any more when it fails.
    running.catch(() => undefined);
    firm.running = running;
    return running;
  }
}
