import { describe, expect, it } from 'vitest';
import { BOOKKEEPING_FORM, checkIntakeAnswers } from '../../src/index.js';

// Intake guide B: Bookkeeping rows (BK). Synthetic answers only.

const form = BOOKKEEPING_FORM;
const check = (answers: Record<string, unknown>, uploads: Record<string, number> = {}) => {
  const result = checkIntakeAnswers(form, answers, {
    mode: 'submit',
    today: '2026-10-08',
    uploads,
  });
  return { ...result, paths: result.issues.map((i) => i.path.join('.')) };
};

describe('BK-01.1 no expenses yet', () => {
  it('continues with "No expenses yet", and with no category chosen', () => {
    const none = check({ commonExpenses: ['NONE'] });
    expect(none.paths).not.toContain('commonExpenses');
    expect(none.answers['commonExpenses']).toEqual(['NONE']);
    expect(check({}).paths).not.toContain('commonExpenses');
    expect(check({}).paths).not.toContain('assets');
  });

  it('does not take it together with an expense', () => {
    expect(check({ commonExpenses: ['NONE', 'RENT'] }).paths).toContain('commonExpenses');
  });
});
