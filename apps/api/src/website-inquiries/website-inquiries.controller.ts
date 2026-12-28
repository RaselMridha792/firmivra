import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  PublicInquiry,
  type PublicInquiryResponse,
  UpdateWebsiteInquiryRequest,
  WebsiteInquiriesQuery,
  type WebsiteInquiry,
  WebsiteInquiryId,
  type WebsiteInquiryList,
} from '@firmivra/types';
import type { z } from 'zod';
import { Public, Roles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { WebsiteInquiriesService } from './website-inquiries.service.js';

/**
 * FIR-70 H08, H11, H12, H13: the website's forms. Public, no session; JSON from the site's own
 * origin (the cross-site guard, like every public POST). A burst from one IP is stopped in memory
 * first; the hourly limits every API task shares are in the service.
 */
@Controller('public/inquiries')
export class PublicInquiriesController {
  constructor(private readonly inquiries: WebsiteInquiriesService) {}

  @Post()
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(
    @Body(new ZodValidationPipe(PublicInquiry)) body: z.output<typeof PublicInquiry>,
  ): Promise<PublicInquiryResponse> {
    return this.inquiries.create(body);
  }
}

/** Super Admin: Leads & CRM > Website Inquiries, and the website rows of Integrations > Requests. */
@Controller('admin/website-inquiries')
@Roles('SUPER_ADMIN')
export class AdminWebsiteInquiriesController {
  constructor(private readonly inquiries: WebsiteInquiriesService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(WebsiteInquiriesQuery))
    query: z.output<typeof WebsiteInquiriesQuery>,
  ): Promise<WebsiteInquiryList> {
    return this.inquiries.list(query);
  }

  @Patch(':id')
  update(
    @Param('id', new ZodValidationPipe(WebsiteInquiryId)) id: string,
    @Body(new ZodValidationPipe(UpdateWebsiteInquiryRequest)) body: UpdateWebsiteInquiryRequest,
  ): Promise<WebsiteInquiry> {
    return this.inquiries.update(id, body);
  }
}
