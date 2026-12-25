import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { DocumentsModule } from '../storage/documents.controller.js';
import { INVOICE_LOGO_PROVIDERS } from '../payments/invoices/invoice-logo.js';
import { TaxCalculatorService } from './calculator.service.js';
import { MyTaxPlansController } from './my-tax-plans.controller.js';
import { MyTaxPlansService } from './my-tax-plans.service.js';
import { TaxOpportunitiesService } from './opportunities.service.js';
import { TaxOverviewService } from './overview.service.js';
import { TaxPlanPdfService } from './plan-pdf.service.js';
import { TaxPlanReadService } from './plan-read.service.js';
import { ProjectDeadlinesController } from './project-deadlines.controller.js';
import { ProjectDeadlinesService } from './project-deadlines.service.js';
import { TaxPlansService } from './plans.service.js';
import { TaxScreeningService } from './screening.service.js';
import { PlanningStrategiesService } from './strategies.service.js';
import { TaxPlanningController } from './tax-planning.controller.js';

/**
 * The Tax Planning & Strategy module (R55; contract in packages/types/src/tax-planning): the
 * overview and Clients tab, plans with figures, strategies, documents, versions and delivery,
 * the strategy library, the opportunity queue with its review actions and the screening run, the
 * Tax Savings Calculator with saved scenarios, the Tax Calendar and Resources. The tax tables,
 * screening rules and resource catalog live in code (docs/work/R55-tax-planning.md).
 */
@Module({
  // R04: the client's link to a plan file shared with them is Documents' own download link.
  imports: [MessagesModule, NotificationsModule, DocumentsModule],
  // P4-8: the client's own plans in the portal.
  controllers: [TaxPlanningController, ProjectDeadlinesController, MyTaxPlansController],
  providers: [
    TaxPlanReadService,
    TaxPlansService,
    // Review 3 (R01): the plan's PDF, with the firm's logo as its invoices have it.
    TaxPlanPdfService,
    ...INVOICE_LOGO_PROVIDERS,
    PlanningStrategiesService,
    TaxOpportunitiesService,
    TaxScreeningService,
    TaxCalculatorService,
    TaxOverviewService,
    ProjectDeadlinesService,
    MyTaxPlansService,
  ],
})
export class TaxPlanningModule {}
