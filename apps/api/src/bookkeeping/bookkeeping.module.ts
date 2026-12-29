import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { DocumentsModule } from '../storage/documents.controller.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { BookkeepingClientsService } from './bookkeeping-clients.service.js';
import { BookkeepingConnectionsService } from './bookkeeping-connections.service.js';
import { BookkeepingPeriodsService } from './bookkeeping-periods.service.js';
import { BookkeepingReportsService } from './bookkeeping-reports.service.js';
import { BookkeepingStatusService } from './bookkeeping-status.service.js';
import { BookkeepingTermsController } from './bookkeeping-terms.controller.js';
import { BookkeepingTermsService } from './bookkeeping-terms.service.js';
import { BookkeepingController } from './bookkeeping.controller.js';
import { BookkeepingReportVersionsService } from './bookkeeping-report-versions.service.js';
import { BookkeepingTransactionsService } from './bookkeeping-transactions.service.js';
import { BookkeepingStatementReadService } from './bookkeeping-statement-read.service.js';
import { BookkeepingWorkflowsService } from './bookkeeping-workflows.service.js';
import { MyBookkeepingTermsController } from './my-bookkeeping-terms.controller.js';
import { MyBookkeepingTermsService } from './my-bookkeeping-terms.service.js';

/** The firm's bookkeeping work (contract in packages/types/src/bookkeeping). */
@Module({
  // BK-CP3 and the sent terms' notice: the Notifier. Review 3 (I01): the providers' setup.
  // Flow-N12: the statement file's bytes (DOCUMENT_STORAGE).
  // M11: an onboarding or a cleanup is a task (TaskWriteService).
  imports: [NotificationsModule, IntegrationsModule, DocumentsModule, TasksModule],
  // Terms first: its fixed paths must never meet an `:id` route of the main controller. The
  // portal's terms (BK-CP3) are under /portal and meet neither.
  controllers: [BookkeepingTermsController, BookkeepingController, MyBookkeepingTermsController],
  providers: [
    MyBookkeepingTermsService,
    BookkeepingStatusService,
    BookkeepingClientsService,
    BookkeepingConnectionsService,
    BookkeepingPeriodsService,
    BookkeepingReportsService,
    BookkeepingTermsService,
    BookkeepingTransactionsService,
    BookkeepingReportVersionsService,
    BookkeepingStatementReadService,
    BookkeepingWorkflowsService,
  ],
})
export class BookkeepingModule {}
