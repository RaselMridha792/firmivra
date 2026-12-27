import { describe, expect, it } from 'vitest';
import { returnTypeLabel } from './return-type';

describe('the return type shown beside the agreement (Intake guide A AT-07.3)', () => {
  it('says Personal, Business or Both', () => {
    expect(returnTypeLabel({ returnTypes: ['PERSONAL'] })).toBe('Personal');
    expect(returnTypeLabel({ returnTypes: ['BUSINESS'] })).toBe('Business');
    expect(returnTypeLabel({ returnTypes: ['BOTH'] })).toBe('Both');
    expect(returnTypeLabel({ returnTypes: ['BUSINESS', 'PERSONAL'] })).toBe('Both');
  });

  it('says nothing for a form that does not ask, or before an answer', () => {
    expect(returnTypeLabel({})).toBeNull();
    expect(returnTypeLabel({ returnTypes: [] })).toBeNull();
    expect(returnTypeLabel({ returnTypes: null })).toBeNull();
  });
});
