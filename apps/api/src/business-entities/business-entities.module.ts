import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.controller.js';
import { BusinessEntitiesController } from './business-entities.controller.js';
import { BusinessEntitiesService } from './business-entities.service.js';

@Module({
  imports: [SettingsModule],
  controllers: [BusinessEntitiesController],
  providers: [BusinessEntitiesService],
})
export class BusinessEntitiesModule {}
