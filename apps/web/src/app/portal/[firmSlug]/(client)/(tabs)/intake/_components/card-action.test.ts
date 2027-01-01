import { describe, expect, it } from 'vitest';
import { cardAction } from './card-action';

describe('cardAction (Intake Forms Review 3, IF-N3)', () => {
  it('gives each status one primary action', () => {
    expect(cardAction('SENT').label).toBe('Start');
    expect(cardAction('SENT', 2).label).toBe('Continue');
    expect(cardAction('IN_PROGRESS').label).toBe('Continue');
    expect(cardAction('NEEDS_CORRECTION')).toEqual({ label: 'Fix and Resubmit', tone: 'primary' });
    for (const s of ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'])
      expect(cardAction(s)).toEqual({ label: 'View Submission', tone: 'quiet' });
    expect(cardAction('EXPIRED').label).toBe('View');
  });
});
