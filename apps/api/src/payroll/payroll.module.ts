import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { PayrollClientsService } from './payroll-clients.service.js';
import { PayrollConfirmationsService } from './payroll-confirmations.service.js';
import { PayrollRecordsService } from './payroll-records.service.js';
import { PayrollRunsService } from './payroll-runs.service.js';
import { PayrollWorkersService } from './payroll-workers.service.js';
import { PayrollController } from './payroll.controller.js';
import { MyPayrollConfirmationsController } from './my-payroll-confirmations.controller.js';

/** The firm's payroll tracking (contract in packages/types/src/payroll). */
@Module({
  // Payroll Review 3 Flow-N7: Sync Completed Payroll runs the connection's real sync.
  imports: [IntegrationsModule],
  controllers: [PayrollController, MyPayrollConfirmationsController],
  providers: [
    PayrollClientsService,
    PayrollWorkersService,
    PayrollRunsService,
    PayrollRecordsService,
    PayrollConfirmationsService,
  ],
})
export class PayrollModule {}
