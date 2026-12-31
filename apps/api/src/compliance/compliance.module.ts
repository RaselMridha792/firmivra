import { Module } from '@nestjs/common';
import { ComplianceCalendarsService } from './compliance-calendars.service.js';
import { ComplianceDeadlineActionsService } from './compliance-deadline-actions.service.js';
import { ComplianceDeadlinesService } from './compliance-deadlines.service.js';
import { ComplianceInsightsModule } from './compliance-insights.module.js';
import { ComplianceLibraryController } from './compliance-library.controller.js';
import { ComplianceRecurrencesService } from './compliance-recurrences.service.js';
import { ComplianceRulesService } from './compliance-rules.service.js';
import { ComplianceSettingsService } from './compliance-settings.service.js';
import { ClientComplianceController, ComplianceController } from './compliance.controller.js';
import { ComplianceFiscalYearService } from './compliance-fiscal-year.service.js';
import { MyFiscalYearController } from './compliance-portal.controller.js';
import { ComplianceReminderNowService } from './compliance-reminder-now.service.js';
import { ComplianceReminderJob } from './compliance-reminder.job.js';
import {
  ClientSchedulesController,
  DeadlineSchedulesController,
  FirmSchedulesController,
  MySchedulesController,
} from './compliance-schedules.controller.js';
import { ComplianceSchedulesService } from './compliance-schedules.service.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';

/** The firm's Compliance & Deadlines (contract in packages/types/src/compliance). */
@Module({
  controllers: [
    ComplianceController,
    ClientComplianceController,
    ComplianceLibraryController,
    MyFiscalYearController,
    DeadlineSchedulesController,
    FirmSchedulesController,
    ClientSchedulesController,
    MySchedulesController,
  ],
  providers: [
    ComplianceDeadlinesService,
    ComplianceDeadlineActionsService,
    ComplianceCalendarsService,
    ComplianceRecurrencesService,
    ComplianceRulesService,
    ComplianceSettingsService,
    ComplianceFiscalYearService,
    ComplianceSchedulesService,
    ComplianceReminderNowService,
    ComplianceReminderJob,
  ],
  // Automations' Create deadline (R55, the lead's one-off exception): Compliance's own create.
  exports: [ComplianceDeadlineActionsService],
  // Compliance Review 3, part 2: due dates, the header, the At Risk queue and change previews.
  // NotificationsModule: the Notifier, for the reminders sent by hand and on schedule.
  imports: [ComplianceInsightsModule, NotificationsModule],
})
export class ComplianceModule {}
