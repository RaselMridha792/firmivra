import { Module } from '@nestjs/common';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import {
  AdminWebsiteInquiriesController,
  PublicInquiriesController,
} from './website-inquiries.controller.js';
import { WebsiteInquiriesService } from './website-inquiries.service.js';

@Module({
  controllers: [PublicInquiriesController, AdminWebsiteInquiriesController],
  providers: [AdminPrisma, WebsiteInquiriesService],
})
export class WebsiteInquiriesModule {}
