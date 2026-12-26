import { describe, expect, it } from 'vitest';
import { toolStackExample, TOOL_STACK_KEYS, WORKSPACE_TOOLS } from './tool-stack';

describe('toolStackExample', () => {
  it('Tax & Accounting: 10 listed tools become 4, three specialists remain', () => {
    const ex = toolStackExample('tax');
    expect(ex.title).toBe('Tax & Accounting: example tool stack');
    expect(ex.beforeCount).toBe(10);
    expect(ex.afterCount).toBe(4);
    expect(ex.retained).toEqual([
      'Tax-preparation / filing software',
      'Accounting ledger',
      'Payment processor',
    ]);
    expect(ex.reduction).toBe(
      '6 fewer separate tools/services in this scenario: seven workspace apps become one, while 3 specialist tools/services remain.',
    );
  });

  it('Professional Services: 9 listed tools become 3, two specialists remain', () => {
    const ex = toolStackExample('professional');
    expect(ex.beforeCount).toBe(9);
    expect(ex.afterCount).toBe(3);
    expect(ex.retained).toEqual(['Specialist service software', 'Payment processor']);
    expect(ex.reduction).toMatch(/^6 fewer .* while 2 specialist tools\/services remain\.$/);
  });

  it('lists the seven workspace tools first, then the specialists, marked as such', () => {
    for (const key of TOOL_STACK_KEYS) {
      const ex = toolStackExample(key);
      expect(ex.before.slice(0, 7).map((t) => t.name)).toEqual([...WORKSPACE_TOOLS]);
      expect(ex.before.slice(0, 7).every((t) => !t.specialist)).toBe(true);
      expect(ex.before.slice(7).every((t) => t.specialist)).toBe(true);
      expect(ex.beforeCount).toBe(ex.before.length);
    }
  });

  it('returns fresh lists, so a caller cannot change the shared example', () => {
    toolStackExample('tax').retained.push('Something else');
    expect(toolStackExample('tax').retained).toHaveLength(3);
  });
});
