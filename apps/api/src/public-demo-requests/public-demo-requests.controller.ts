import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicDemoRequest, type PublicDemoRequestResponse } from '@firmivra/types';
import type { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PublicDemoRequestsService } from './public-demo-requests.service.js';

/**
 * FIR-70 H07: the website's Schedule Demo. Public, no session; JSON from the site's own origin
 * (the cross-site guard, like every public POST). A burst from one IP is stopped in memory first;
 * the hourly limits every API task shares are in the service.
 */
@Controller('public/demo-requests')
export class PublicDemoRequestsController {
  constructor(private readonly requests: PublicDemoRequestsService) {}

  @Post()
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(
    @Body(new ZodValidationPipe(PublicDemoRequest)) body: z.output<typeof PublicDemoRequest>,
  ): Promise<PublicDemoRequestResponse> {
    return this.requests.create(body);
  }
}
