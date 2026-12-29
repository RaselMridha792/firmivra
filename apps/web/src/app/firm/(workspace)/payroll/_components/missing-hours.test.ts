import type { PayrollRunLine } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { missingHours } from './missing-hours';

const line = (
  displayName: string,
  over: Partial<Omit<PayrollRunLine, 'worker'>> = {},
  worker: Partial<PayrollRunLine['worker']> = {},
): PayrollRunLine => ({
  id: 'l',
  worker: {
    id: 'w',
    displayName,
    workerType: 'FULL_TIME',
    status: 'ACTIVE',
    payType: 'HOURLY',
    rateCents: 2000,
    ...worker,
  },
  hours: 0,
  regularPayCents: 0,
  overtimePayCents: 0,
  otherEarningsCents: 0,
  deductionsCents: 0,
  totalPayCents: 0,
  status: 'READY',
  note: null,
  ...over,
});

describe('missingHours (Templates Review 3 M12)', () => {
  it('names hourly workers with no hours, and nobody who owes none', () => {
    expect(
      missingHours([
        line('Hourly Fake'),
        line('New Fake', { status: 'PENDING_CHANGE' }, { status: 'PENDING_SETUP' }),
        line('Sent Fake', { hours: 80 }),
        line('Salary Fake', {}, { payType: 'SALARY' }),
        line('Leave Fake', {}, { status: 'ON_LEAVE' }),
        line('Gone Fake', {}, { status: 'INACTIVE' }),
        line('Excluded Fake', { status: 'EXCLUDED' }),
      ]),
    ).toEqual(['Hourly Fake', 'New Fake']);
  });
});
