'use client';

import type { PayrollRun } from '@firmivra/types';
import {
  type ChecklistChoice,
  ChecklistFromTemplate,
} from '../../../../../components/checklist-from-template';
import { useApiQuery } from '../../../../../lib/query';
import { usePayrollApi } from './payroll-api';
import { PAYROLL_KEY, periodText, taskPeriod } from './payroll-shared';

type Period = Pick<PayrollRun, 'periodStart' | 'periodEnd' | 'payDate'>;

/** M12: a pay period's checklist, due on its pay date unless that day has passed. */
export const payPeriodChecklist = (p: Period, today: string | undefined): ChecklistChoice => ({
  value: 'pay-period',
  label: 'Pay-period checklist',
  title: `Payroll checklist: ${periodText(p.periodStart, p.periodEnd)}`,
  details: `For ${taskPeriod(p)}.`,
  ...(today && p.payDate >= today ? { dueOn: p.payDate } : {}),
});

/** Templates Review 3 M12: Use a Template on a pay run: its own period's checklist. */
export function PayrollChecklist({ run, today }: { run: PayrollRun; today: string | undefined }) {
  const payroll = usePayrollApi();
  const ws = useApiQuery([...PAYROLL_KEY, 'client', run.payrollClientId], () =>
    payroll.getClient(run.payrollClientId),
  );
  if (!ws.data) return null;
  return (
    <ChecklistFromTemplate
      client={run.client}
      engagementId={ws.data.engagementId}
      choices={[payPeriodChecklist(run, today)]}
      target="Pay-period checklist"
    />
  );
}
