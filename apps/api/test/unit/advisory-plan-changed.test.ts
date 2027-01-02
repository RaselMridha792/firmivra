import { describe, expect, it } from 'vitest';
import { changedSince } from '../../src/advisory/advisory-plans.service.js';

const body = { targetYear: 2027, profile: { a: 1 }, assessment: {}, strategy: {} };
const plan = { ...body, name: 'Plan', planType: 'COMPREHENSIVE', document: {} };
const kept = { ...body, planName: 'Plan' };
const sections = (text: string) => ({
  sections: [{ key: 'RISKS', included: true, text }],
});

describe('a plan compared with its finalized version', () => {
  it('sees a changed section, whatever order the keys were stored in', () => {
    const version = { ...kept, planType: 'COMPREHENSIVE', document: sections('One supplier') };
    const same = { sections: [{ text: 'One supplier', included: true, key: 'RISKS' }] };
    expect(changedSince({ ...plan, document: same }, version)).toBe(false);
    expect(changedSince({ ...plan, document: sections('Two') }, version)).toBe(true);
    expect(changedSince({ ...plan, planType: 'REGULAR', document: same }, version)).toBe(true);
  });

  it('a version kept before the sections: unchanged until a section is written', () => {
    expect(changedSince(plan, kept)).toBe(false);
    expect(changedSince({ ...plan, document: sections('New words') }, kept)).toBe(true);
  });
});
