// Unit tests of Compliance & Deadlines Review 3 (firmivra-team #91, part 1). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { statusChange } from '../../src/compliance/compliance-deadline-actions.service.js';

describe('R06: the reopen entry shows the values it kept', () => {
  const completed = {
    status: 'COMPLETED',
    confirmationNumber: 'FAKE-CONF-1001',
    filedOn: new Date('2026-04-10T00:00:00.000Z'),
  };

  it('writes the kept filed-on day and confirmation number with their values', () => {
    const meta = statusChange(completed, {
      status: 'UPCOMING',
      completedAt: null,
      completedByUserId: null,
    });
    expect(meta).toMatchObject({
      from: 'COMPLETED',
      to: 'UPCOMING',
      kept: ['filedOn', 'confirmationNumber'],
      retainedFiledOn: '2026-04-10',
      retainedConfirmationNumber: 'FAKE-CONF-1001',
    });
  });

  it('names only what was there to keep', () => {
    const meta = statusChange(
      { ...completed, confirmationNumber: null },
      { status: 'UPCOMING', completedAt: null, completedByUserId: null },
    );
    expect(meta['kept']).toEqual(['filedOn']);
    expect(meta['retainedFiledOn']).toBe('2026-04-10');
    expect(meta).not.toHaveProperty('retainedConfirmationNumber');
  });

  it('writes no retained values for any other status change', () => {
    const meta = statusChange(
      { status: 'UPCOMING', confirmationNumber: null, filedOn: null },
      { status: 'IN_PROGRESS' },
    );
    expect(meta).not.toHaveProperty('kept');
    expect(meta).not.toHaveProperty('retainedFiledOn');
    expect(meta).not.toHaveProperty('retainedConfirmationNumber');
  });
});
