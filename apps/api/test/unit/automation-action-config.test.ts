import { describe, expect, it } from 'vitest';
import { sameActionConfig } from '../../src/automations/engine.service.js';

describe('automation action config comparison', () => {
  it('ignores object key order but keeps different values distinct', () => {
    expect(
      sameActionConfig(
        { status: 'IN_PROGRESS', note: 'same' },
        { note: 'same', status: 'IN_PROGRESS' },
      ),
    ).toBe(true);
    expect(sameActionConfig({ status: 'IN_PROGRESS' }, { status: 'ON_HOLD' })).toBe(false);
  });
});
