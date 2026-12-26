import { Module } from '@nestjs/common';
import { PublicPlansController } from './public-plans.controller.js';
import { PublicPlansService } from './public-plans.service.js';

@Module({
  controllers: [PublicPlansController],
  providers: [PublicPlansService],
})
export class PublicPlansModule {}
