import { Controller, Get } from '@nestjs/common';
import type { PublicPlanList } from '@firmivra/types';
import { Public } from '../auth/decorators.js';
import { PublicPlansService } from './public-plans.service.js';

/** FIR-70 H05: the website's Packages & Pricing reads the active plans here, signed out. */
@Controller('public/plans')
export class PublicPlansController {
  constructor(private readonly plans: PublicPlansService) {}

  @Get()
  @Public()
  list(): Promise<PublicPlanList> {
    return this.plans.list();
  }
}
