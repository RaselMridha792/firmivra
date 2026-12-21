import { describe, expect, it } from 'vitest';
import type { PromotionCodeCheck } from '@firmivra/types';
import { checkText } from './promotion-check-text';

const promotion = {
  id: '0199c0e0-0f00-7000-8000-000000000001',
  name: 'Spring offer',
  startsOn: '2030-01-15',
  endsOn: '2030-01-31',
  eligibility: 'ALL_CLIENTS',
  usageLimit: 4,
} as const;

const check = (result: PromotionCodeCheck['result'], extra: Partial<PromotionCodeCheck> = {}) =>
  ({
    result,
    promotion,
    priceCents: 10_000,
    discountCents: null,
    conflict: null,
    scope: [],
    ...extra,
  }) as PromotionCodeCheck;

describe('promotion code guidance (R13)', () => {
  it('explains when a code has not started and when it expired', () => {
    expect(checkText(check('NOT_STARTED'))).toContain('Try again after it starts');
    expect(checkText(check('NOT_STARTED'))).toContain('Jan 15, 2030');
    expect(checkText(check('EXPIRED'))).toContain('Ask the firm for a current code');
    expect(checkText(check('EXPIRED'))).toContain('Jan 31, 2030');
  });

  it('names the eligible scope and suggests choosing an eligible item', () => {
    const text = checkText(check('WRONG_PACKAGE', { scope: ['Annual Tax Package'] }));
    expect(text).toContain('Choose an eligible package');
    expect(text).toContain('Annual Tax Package');
  });

  it('explains non-stacking and suggests which action to take', () => {
    const text = checkText(
      check('DOES_NOT_STACK', { conflict: { id: promotion.id, name: 'Automatic discount' } }),
    );
    expect(text).toContain('Remove one discount or ask the firm which one to use');
    expect(text).toContain('Automatic discount');
  });

  it('explains an exhausted code and how to proceed', () => {
    expect(checkText(check('USAGE_LIMIT_REACHED'))).toBe(
      '"Spring offer" has reached its usage limit. Ask the firm for another current code.',
    );
  });

  it('helps with an unknown or inactive code', () => {
    expect(checkText(check('UNKNOWN_CODE', { promotion: null }))).toContain(
      'Check the spelling or ask the firm for a current code',
    );
    expect(checkText(check('NOT_ACTIVE'))).toContain('Ask the firm to activate it');
  });
});
