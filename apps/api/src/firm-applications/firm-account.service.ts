import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import type { FirmAccountAction } from '@firmivra/types';
import { z } from 'zod';
import {
  type FirmHold,
  SubscriptionsChangeService,
} from '../admin-subscriptions/subscriptions-changes.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AdminPrisma } from './admin-prisma.js';
import { FirmDataDownloadsService } from '../firm-data-downloads/firm-data-downloads.service.js';

/** The audit action each account action writes; the firm page's Account History reads them. */
export const FIRM_ACCOUNT_AUDIT = {
  suspend: 'business.suspended',
  reactivate: 'business.reactivated',
  close: 'business.closed',
} as const satisfies Record<FirmAccountAction, string>;

type Status = 'PENDING_SETUP' | 'ACTIVE' | 'SUSPENDED' | 'CLOSED';

/** The statuses each action starts from (Closed is final; the database refuses any way out). */
export const FIRM_ACCOUNT_FROM: Record<FirmAccountAction, readonly Status[]> = {
  suspend: ['ACTIVE', 'PENDING_SETUP'],
  reactivate: ['SUSPENDED'],
  close: ['ACTIVE', 'PENDING_SETUP', 'SUSPENDED'],
};

/** The part of a suspension's audit row that Reactivate reads back. */
const Suspension = z.object({
  held: z.object({ changeId: z.uuid().nullable(), scheduleIds: z.array(z.uuid()) }),
});

/** What the Actions menu offers for a firm in `status` (FirmRecord.can). */
export const firmAccountCan = (status: string) => ({
  suspend: (FIRM_ACCOUNT_FROM.suspend as readonly string[]).includes(status),
  reactivate: (FIRM_ACCOUNT_FROM.reactivate as readonly string[]).includes(status),
  close: (FIRM_ACCOUNT_FROM.close as readonly string[]).includes(status),
});

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const statusChanged = () =>
  new ConflictException({
    code: 'FIRM_STATUS_CHANGED',
    message: "This firm's status has changed. Reload the page to see it.",
  });

/**
 * A firm's account actions (SA-FRM-F03, F04, Y10): one server action per change of state, for the
 * firm page's Actions menu and Billing's Suspend and Cancel Account (SA-BIL-A2e). Admin
 * scope as the signed-in Super Admin: the database lets it change only the status, never out of
 * Closed, and records the closure time itself. The firm's subscription and recurring schedules
 * follow (Subscriptions); the change, theirs and its audit row commit together.
 * While a firm is Suspended or Closed every firm route refuses its people (TenantGuard: 403
 * BUSINESS_INACTIVE); nothing of the firm's own data is read or changed here.
 */
@Injectable()
export class FirmAccountService {
  private readonly logger = new Logger(FirmAccountService.name);
  constructor(
    private readonly admin: AdminPrisma,
    private readonly audit: AuditService,
    private readonly downloads: FirmDataDownloadsService,
    private readonly subscriptions: SubscriptionsChangeService,
  ) {}

  /**
   * Suspend (Active or Pending Setup), Reactivate (Suspended: back to Active, or to Pending Setup
   * if the owner never finished setup) or Close (any status but Closed). 404 for an unknown firm;
   * 409 FIRM_STATUS_CHANGED when it is no longer in a status the action starts from, such as a
   * second administrator's click a moment later.
   */
  async change(id: string, action: FirmAccountAction, reason: string): Promise<void> {
    await this.admin.transaction(async (tx) => {
      // The firm's row first: a second action at the same moment waits, then meets this one's
      // status, so the history's "from" is always the status it changed.
      await tx.$queryRaw`SELECT 1 FROM businesses WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const firm = await tx.business.findUnique({
        where: { id },
        select: { status: true, activatedAt: true },
      });
      if (!firm) throw notFound();
      const to: Status =
        action === 'suspend'
          ? 'SUSPENDED'
          : action === 'close'
            ? 'CLOSED'
            : firm.activatedAt
              ? 'ACTIVE'
              : 'PENDING_SETUP';
      // Only from a status the action starts from: of two clicks at once, the second finds the
      // status already changed.
      const { count } = await tx.business.updateMany({
        where: { id, status: { in: [...FIRM_ACCOUNT_FROM[action]] } },
        data: { status: to },
      });
      if (count === 0) throw statusChanged();
      let held: FirmHold | undefined;
      if (action === 'suspend') held = await this.subscriptions.suspendFirmIn(tx, id, reason);
      else if (action === 'close') await this.subscriptions.closeFirmIn(tx, id, reason);
      else await this.bringBack(tx, id, reason);
      // The platform's row (no firm): the reason is the Super Admin's, never sent to the firm.
      await this.audit.logIn(
        tx,
        FIRM_ACCOUNT_AUDIT[action],
        { type: 'business', id },
        { reason, from: firm.status, to, ...(held ? { held } : {}) },
        { businessId: null },
      );
    });
    if (action === 'close') {
      try {
        await this.downloads.ensureAutomaticGrant(id);
      } catch (error) {
        this.logger.warn(
          `Could not issue the closed-firm download grant for ${id}: ${error instanceof Error ? error.name : 'Error'}`,
        );
      }
    }
  }

  /** What the firm's latest suspension changed goes back (one from before it kept this: nothing). */
  private async bringBack(tx: TxClient, id: string, reason: string): Promise<void> {
    const row = await tx.auditLog.findFirst({
      where: {
        businessId: null,
        entityType: 'business',
        entityId: id,
        action: FIRM_ACCOUNT_AUDIT.suspend,
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    const kept = Suspension.safeParse(row?.metadata).data;
    if (kept) await this.subscriptions.reactivateFirmIn(tx, id, reason, kept.held);
  }
}
