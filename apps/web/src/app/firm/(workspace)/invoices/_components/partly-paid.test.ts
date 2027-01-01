import { describe, expect, it } from 'vitest';
import { partlyPaidToo } from './partly-paid';

const open = { status: 'OPEN', totalCents: 50_000, balanceDueCents: 20_000 } as const;

describe('partlyPaidToo (Clients Review 3 R08)', () => {
  it('an overdue, due today or due tomorrow invoice with a payment shows Partially Paid too', () => {
    for (const dueState of ['OVERDUE', 'DUE_TODAY', 'DUE_TOMORROW'] as const) {
      expect(partlyPaidToo({ ...open, dueState })).toBe(true);
    }
  });

  it('not when nothing is paid, when Partially Paid is already its tag, or once it is closed', () => {
    expect(partlyPaidToo({ ...open, balanceDueCents: 50_000, dueState: 'OVERDUE' })).toBe(false);
    expect(partlyPaidToo({ ...open, dueState: 'DUE_SOON' })).toBe(false);
    expect(partlyPaidToo({ ...open, dueState: null })).toBe(false);
    expect(partlyPaidToo({ ...open, status: 'PAID', dueState: 'OVERDUE' })).toBe(false);
  });
});
