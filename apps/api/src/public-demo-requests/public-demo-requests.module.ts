import { Module } from '@nestjs/common';
import { PublicDemoRequestsController } from './public-demo-requests.controller.js';
import { PublicDemoRequestsService } from './public-demo-requests.service.js';

@Module({
  controllers: [PublicDemoRequestsController],
  providers: [PublicDemoRequestsService],
})
export class PublicDemoRequestsModule {}
