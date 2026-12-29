import { describe, expect, it } from 'vitest';
import {
  closeItemsFromSteps,
  DEFAULT_CLOSE_CHECKLIST,
  StartBookkeepingWorkflowRequest,
  workflowPeriodEnd,
  workflowSteps,
} from '../../src/index.js';

const structure = {
  documentRequests: [{ title: 'Bank statements', frequency: 'MONTHLY' as const }],
  closeChecklist: ['Review the feed', 'Reconciliations approved'],
  clientUpdates: ['Books are done'],
};

describe('Bookkeeping workflows (Templates Review 3 M11)', () => {
  it('offers a close its checklist, and an onboarding or cleanup the documents first', () => {
    expect(workflowSteps(structure, 'MONTHLY_CLOSE')).toEqual(structure.closeChecklist);
    expect(workflowSteps(structure, 'CLEANUP')).toEqual([
      'Get from the client: Bank statements',
      ...structure.closeChecklist,
    ]);
    expect(workflowSteps(null, 'ONBOARDING')).toEqual([]);
  });

  it('ends the period with its month or quarter, also in a leap year and at a year’s end', () => {
    expect(workflowPeriodEnd('MONTHLY_CLOSE', '2028-02-01')).toBe('2028-02-29');
    expect(workflowPeriodEnd('MONTHLY_CLOSE', '2026-12-01')).toBe('2026-12-31');
    expect(workflowPeriodEnd('QUARTERLY_CLOSE', '2026-10-01')).toBe('2026-12-31');
  });

  it('keeps a known step’s key once and gives every other step its own', () => {
    const known = [...DEFAULT_CLOSE_CHECKLIST, { key: 'step_1', label: 'Own', required: false }];
    const items = closeItemsFromSteps(
      ['Review the feed', 'refunds reviewed', 'Refunds reviewed'],
      known,
    );
    expect(items).toEqual([
      { key: 'step_2', label: 'Review the feed', required: true },
      { key: 'refunds', label: 'refunds reviewed', required: false },
      { key: 'step_3', label: 'Refunds reviewed', required: true },
    ]);
  });

  it('takes only the first day of a month or quarter', () => {
    const base = { templateId: '019a0000-0000-7000-8000-000000000001', steps: ['One'] };
    const ok = (b: object) => StartBookkeepingWorkflowRequest.safeParse({ ...base, ...b }).success;
    expect(ok({ workflow: 'MONTHLY_CLOSE', periodStart: '2026-02-01' })).toBe(true);
    expect(ok({ workflow: 'MONTHLY_CLOSE', periodStart: '2026-02-02' })).toBe(false);
    expect(ok({ workflow: 'QUARTERLY_CLOSE', periodStart: '2026-04-01' })).toBe(true);
    expect(ok({ workflow: 'QUARTERLY_CLOSE', periodStart: '2026-05-01' })).toBe(false);
    expect(ok({ workflow: 'CLEANUP', periodStart: '2026-05-01' })).toBe(false);
  });
});
