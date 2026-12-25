import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  AnswerMyTaxPlanRequest,
  ApproveMyTaxPlanRequest,
  CreateMyTaxPlanRequest,
  type DownloadLink,
  type MyTaxPlan,
  type MyTaxPlanFirmRequest,
  type MyTaxPlanFirmRequestList,
  type MyTaxPlanList,
  TaxPlanId,
} from '@firmivra/types';
import { z } from 'zod';
import { portalLogin } from '../appointments/request-actors.js';
import { CurrentAuth, CurrentTenant, Roles } from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MyTaxPlansService } from './my-tax-plans.service.js';

const idPipe = new ZodValidationPipe(TaxPlanId);

/**
 * P4-8 (Tax Planning Review 2): the signed-in client's tax plans at one firm, in the portal. The
 * firm comes from the slug and the client from the session (TenantGuard), never from the URL.
 */
@Controller('portal/:firmSlug/me/tax-plans')
@Roles('CLIENT')
export class MyTaxPlansController {
  constructor(private readonly mine: MyTaxPlansService) {}

  @Get()
  async list(@CurrentTenant() tenant: TenantContext): Promise<MyTaxPlanList> {
    const me = portalLogin(tenant);
    return { items: await this.mine.list(me.businessId, me.clientAccountId) };
  }

  /** R12: what the firm asked of the client, on every plan of theirs. Before `:id`. */
  @Get('firm-requests')
  async firmRequests(@CurrentTenant() tenant: TenantContext): Promise<MyTaxPlanFirmRequestList> {
    const me = portalLogin(tenant);
    return { items: await this.mine.firmRequests(me.businessId, me.clientAccountId) };
  }

  @Get(':id')
  get(@CurrentTenant() tenant: TenantContext, @Param('id', idPipe) id: string): Promise<MyTaxPlan> {
    const me = portalLogin(tenant);
    return this.mine.get(me.businessId, me.clientAccountId, id);
  }

  /**
   * Review 3 R04: a short-lived link to a file the firm shared with the plan. `?view=1` opens a
   * PDF or an image in the tab. 404 for a file not shared with this client.
   */
  @Get(':id/documents/:documentId/download')
  documentLink(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('documentId', new ZodValidationPipe(z.uuid())) documentId: string,
    @Query('view') view?: string,
  ): Promise<DownloadLink> {
    const me = portalLogin(tenant);
    return this.mine.documentLink(me, id, documentId, view === '1');
  }

  /** Ask a Question, Request a Revision or Request a Meeting. */
  @Post(':id/requests')
  @HttpCode(200)
  ask(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(CreateMyTaxPlanRequest))
    body: z.output<typeof CreateMyTaxPlanRequest>,
  ): Promise<MyTaxPlan> {
    const me = portalLogin(tenant);
    return this.mine.ask(me.businessId, me.clientAccountId, id, body);
  }

  /** Approve the exact version awaiting the client's review. */
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(ApproveMyTaxPlanRequest))
    body: z.output<typeof ApproveMyTaxPlanRequest>,
  ): Promise<MyTaxPlan> {
    const me = portalLogin(tenant);
    return this.mine.approve(me.businessId, me.clientAccountId, id, body);
  }

  /** R12: the client's answer to what the firm asked (the words, optionally their own document). */
  @Post(':id/requests/:requestId/answer')
  @HttpCode(200)
  answer(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('requestId', new ZodValidationPipe(z.uuid())) requestId: string,
    @Body(new ZodValidationPipe(AnswerMyTaxPlanRequest))
    body: z.output<typeof AnswerMyTaxPlanRequest>,
  ): Promise<MyTaxPlanFirmRequest> {
    const me = portalLogin(tenant);
    return this.mine.answer({ ...me, userId: auth.userId }, id, requestId, body);
  }
}
