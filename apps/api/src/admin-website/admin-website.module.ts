import { Module } from '@nestjs/common';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import { AdminWebsiteController } from './admin-website.controller.js';
import { AdminWebsiteService } from './admin-website.service.js';

@Module({
  controllers: [AdminWebsiteController],
  providers: [AdminPrisma, AdminWebsiteService],
  exports: [AdminWebsiteService],
})
export class AdminWebsiteModule {}
