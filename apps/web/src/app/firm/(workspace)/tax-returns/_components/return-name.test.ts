import { describe, expect, it } from 'vitest';
import { clientReturnName } from './return-name';

describe('clientReturnName (Templates Review 3 M10)', () => {
  it('names a return as the client knows it, never by the list’s groups', () => {
    expect(clientReturnName({ filingType: 'INDIVIDUAL', quarter: null })).toBe(
      'Personal Tax Return',
    );
    expect(clientReturnName({ filingType: 'BUSINESS', quarter: null })).toBe('Business Tax Return');
    expect(clientReturnName({ filingType: 'INDIVIDUAL', quarter: 2 })).toBe('Q2 Estimated Tax');
  });
});
