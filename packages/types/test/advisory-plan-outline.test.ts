import { describe, expect, it } from 'vitest';
import {
  AdvisoryPlanDocument,
  AdvisoryPlanDocumentView,
  missingSections,
  planKindOf,
  planSections,
  planTypeLabel,
} from '../src/advisory/plan-outline.js';

const keys = (list: { key: string }[]) => list.map((x) => x.key);

describe('BP-02: the two kinds of plan', () => {
  it('an older plan type is a Regular plan that keeps its words', () => {
    expect([planKindOf('Growth Plan'), planKindOf(null), planKindOf('COMPREHENSIVE')]).toEqual([
      'REGULAR',
      'REGULAR',
      'COMPREHENSIVE',
    ]);
    expect([planTypeLabel('REGULAR'), planTypeLabel('Growth Plan'), planTypeLabel(null)]).toEqual([
      'Regular',
      'Growth Plan',
      null,
    ]);
  });
});

describe('BP-03: the sections', () => {
  it('starts with the executive summary; Funding is out until staff include it', () => {
    const list = planSections('COMPREHENSIVE', {});
    expect(list).toHaveLength(11);
    expect(list[0]).toMatchObject({ key: 'EXECUTIVE_SUMMARY', included: true, text: null });
    expect(list.find((x) => x.key === 'FUNDING')?.included).toBe(false);
  });

  it('keeps the saved order, and puts one not saved yet at its standard place', () => {
    const document = {
      sections: [
        { key: 'RISKS', included: true, text: 'Fake' },
        { key: 'EXECUTIVE_SUMMARY', included: true, text: null },
        // Another kind's section, or one this version does not know, is left aside.
        { key: 'PROFILE', included: true, text: null },
      ],
    };
    const list = keys(planSections('COMPREHENSIVE', document));
    expect(list).toHaveLength(11);
    expect(list.indexOf('RISKS')).toBeLessThan(list.indexOf('EXECUTIVE_SUMMARY'));
    expect(list.at(-1)).toBe('APPENDICES');
    expect(list).not.toContain('PROFILE');
    expect(planSections('COMPREHENSIVE', { sections: 'broken' })).toHaveLength(11);
  });

  it('asks only for written, included, needed sections; a Regular plan needs none', () => {
    const all = missingSections('COMPREHENSIVE', {});
    expect(keys(all)).not.toContain('MILESTONES');
    expect(all).toHaveLength(8);
    expect(missingSections('REGULAR', {})).toEqual([]);
    const sections = [{ key: 'RISKS', included: false, text: null }];
    expect(missingSections('COMPREHENSIVE', { sections })).toHaveLength(7);
  });

  it('refuses a section twice and trims an empty one to nothing', () => {
    const risks = { key: 'RISKS', included: true, text: '  ' } as const;
    expect(AdvisoryPlanDocument.safeParse({ sections: [risks, risks] }).success).toBe(false);
    expect(AdvisoryPlanDocument.parse({ sections: [risks] }).sections![0]!.text).toBeNull();
  });

  it('a plan that also has a page layout is read with its sections; a save may not send one', () => {
    const stored = { sections: [{ key: 'RISKS', included: true, text: 'One' }], layout: { a: 1 } };
    expect(AdvisoryPlanDocumentView.parse(stored)).toEqual({ sections: stored.sections });
    expect(AdvisoryPlanDocument.safeParse(stored).success).toBe(false);
  });
});
