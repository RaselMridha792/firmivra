import { Injectable } from '@nestjs/common';
import type { ComplianceDeadlineOverview } from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { TenantPrisma } from '../database/database.module.js';
import { type ComplianceActor, reachWhere } from './compliance.mappers.js';
import { dueDatesOf } from './compliance-overview.js';
import { errors } from './compliance.shared.js';

/**
 * Compliance Review 3 (firmivra-team #91, part 2): what a deadline shows beyond its stored fields
 * (the four due dates). Reads go through the firm's request-scoped client, with the deadline's
 * own reach (Staff only the deadlines of clients assigned to them: 404 otherwise).
 */
@Injectable()
export class ComplianceInsightsService {
  constructor(
    private readonly tenantPrisma: TenantPrisma,
    private readonly audit: AuditService,
  ) {}

  /** D05: the deadline's original, weekend/holiday-adjusted, extended filing and payment dates. */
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
      },
    });
    if (!d) throw errors.notFound();
    await this.audit.log(
      'compliance.deadline.overview-viewed',
      { type: 'compliance_deadline', id },
      { clientId: d.clientId },
    );
    return { id: d.id, dueDates: dueDatesOf(d) };
  }
}
