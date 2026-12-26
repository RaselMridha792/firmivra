import { Injectable } from '@nestjs/common';
import type { ComplianceDeadlineOverview } from '@firmivra/types';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { zonedDate } from '../appointments/calendar.js';
import { AuditService } from '../audit/audit.service.js';
import { TenantPrisma } from '../database/database.module.js';
import { type ComplianceActor, reachWhere, txOf } from './compliance.mappers.js';
import { headerOf } from './compliance-overview.js';
import { errors } from './compliance.shared.js';

/**
 * Compliance Review 3 (firmivra-team #91, part 2): what Compliance works out beyond the stored
 * fields. Reads go through the firm's request-scoped client, with the records' own reach (Staff
 * only the deadlines and suggestions of clients assigned to them: 404 otherwise).
 */
@Injectable()
export class ComplianceInsightsService {
  constructor(
    private readonly tenantPrisma: TenantPrisma,
    private readonly audit: AuditService,
  ) {}

  /** The firm's calendar day now, in its time zone (business settings). */
  private async firmDay(businessId: string): Promise<string> {
    const timeZone = await firmTimeZone(txOf(this.tenantPrisma.db), businessId);
    return zonedDate(timeZone, Date.now());
  }

  /**
   * D05 and Red-N1: the deadline header (the official due date, the firm's internal target, the
   * next action and the next reminder) and its original, weekend/holiday-adjusted, extended filing
   * and payment dates.
   */
  async overview(
    businessId: string,
    actor: ComplianceActor,
    id: string,
  ): Promise<ComplianceDeadlineOverview> {
    const d = await this.tenantPrisma.db.complianceDeadline.findFirst({
      where: { AND: [{ businessId, id }, reachWhere(actor)] },
      select: {
        id: true,
        clientId: true,
        statutoryDueOn: true,
        dueOn: true,
        extensionFiledOn: true,
        extendedDueOn: true,
        paymentDueOn: true,
        status: true,
        assignedUserId: true,
        reminders: { select: { daysBefore: true, inApp: true, channels: true } },
      },
    });
    if (!d) throw errors.notFound();
    await this.audit.log(
      'compliance.deadline.overview-viewed',
      { type: 'compliance_deadline', id },
      { clientId: d.clientId },
    );
    return { id: d.id, ...headerOf(d, await this.firmDay(businessId)) };
  }
}
