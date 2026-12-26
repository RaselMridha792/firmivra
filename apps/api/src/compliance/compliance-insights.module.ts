import { Module } from '@nestjs/common';
import { ComplianceInsightsController } from './compliance-insights.controller.js';
import { ComplianceInsightsService } from './compliance-insights.service.js';

/**
 * Compliance Review 3 (firmivra-team #91, part 2): the deadline's due dates and header, the At
 * Risk work queue and the change previews, part of the firm's Compliance & Deadlines.
 */
@Module({
  controllers: [ComplianceInsightsController],
  providers: [ComplianceInsightsService],
})
export class ComplianceInsightsModule {}
