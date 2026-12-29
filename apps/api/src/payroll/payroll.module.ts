import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { ReportsModule } from '../reports/reports.module.js';
import { DOCUMENTS_CONFIG, loadDocumentsConfig } from '../storage/config.js';
import { PayrollClientsService } from './payroll-clients.service.js';
import { PayrollConfirmationsService } from './payroll-confirmations.service.js';
import { PayrollLocationsService } from './payroll-locations.service.js';
import { PayrollProviderService } from './payroll-provider.service.js';
import { PayrollRecordsService } from './payroll-records.service.js';
import { PayrollRunsService } from './payroll-runs.service.js';
import { PayrollWorkersService } from './payroll-workers.service.js';
import { PayrollController } from './payroll.controller.js';
import { MyPayrollConfirmationsController } from './my-payroll-confirmations.controller.js';

/** The firm's payroll tracking (contract in packages/types/src/payroll). */
@Module({
  // Payroll Review 3 Flow-N7: Sync Completed Payroll runs the connection's real sync. Flow-N8:
  // a generated report's PDF goes to the documents bucket (ReportsModule's store) and its
  // publish notifies the client (Notifier).
  imports: [IntegrationsModule, NotificationsModule, ReportsModule],
  controllers: [PayrollController, MyPayrollConfirmationsController],
  providers: [
    { provide: DOCUMENTS_CONFIG, useFactory: () => loadDocumentsConfig() },
    PayrollClientsService,
    PayrollWorkersService,
    PayrollRunsService,
    PayrollRecordsService,
    PayrollConfirmationsService,
    PayrollLocationsService,
    PayrollProviderService,
  ],
})
export class PayrollModule {}
