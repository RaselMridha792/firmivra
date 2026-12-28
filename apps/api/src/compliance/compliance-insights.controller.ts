import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  type ComplianceDeadlineOverview,
  ComplianceDeadlineId,
  type ComplianceSuggestionExplanation,
  ComplianceSuggestionId,
  type ComplianceWorkQueue,
  ComplianceWorkQueueQuery,
  type DeadlineChangePreview,
  DeadlineChangePreviewRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { Access, CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { actorOf } from '../workspaces/common.js';
import { ComplianceInsightsService } from './compliance-insights.service.js';

/**
 * Compliance Review 3 (firmivra-team #91, part 2; contract in
 * packages/types/src/compliance/review3b.ts). Everyone with the permission grid's COMPLIANCE view;
 * Staff reach only the deadlines of clients assigned to them. The firm comes from TenantGuard.
 */
@Controller('business/compliance')
@Access('COMPLIANCE')
@Roles(...FIRM_STAFF)
export class ComplianceInsightsController {
  constructor(private readonly insights: ComplianceInsightsService) {}

  /** D05 and Red-N1: the header and the four due dates of one deadline. */
  @Get('deadlines/:id/overview')
  overview(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(ComplianceDeadlineId))
    deadlineId: string,
  ): Promise<ComplianceDeadlineOverview> {
    return this.insights.overview(tenant.businessId, actorOf(auth, tenant), deadlineId);
  }

  /** Red-N2: the at-risk deadlines, why, who owns them and what to do next. */
  @Get('work-queue')
  workQueue(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ComplianceWorkQueueQuery))
    q: z.output<typeof ComplianceWorkQueueQuery>,
  ): Promise<ComplianceWorkQueue> {
    return this.insights.workQueue(tenant.businessId, actorOf(auth, tenant), q);
  }

  /** Red-N3: why a deadline was suggested: the rule, the client inputs and the date's source. */
  @Get('suggestions/:id/explanation')
  explainSuggestion(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(ComplianceSuggestionId))
    suggestion: string,
  ): Promise<ComplianceSuggestionExplanation> {
    return this.insights.explainSuggestion(tenant.businessId, actorOf(auth, tenant), suggestion);
  }

  /** Red-N4: what saving the edited dates and reminders would change, before saving. */
  @Post('deadlines/:id/change-preview')
  @HttpCode(200)
  changePreview(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(ComplianceDeadlineId))
    deadlineId: string,
    @Body(new ZodValidationPipe(DeadlineChangePreviewRequest))
    body: z.output<typeof DeadlineChangePreviewRequest>,
  ): Promise<DeadlineChangePreview> {
    return this.insights.changePreview(tenant.businessId, actorOf(auth, tenant), deadlineId, body);
  }
}
