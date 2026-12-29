import { describe, expect, it } from 'vitest';
import { planChecklist, workChecklists } from './plan-checklists';

describe('M13 plan checklists', () => {
  it('names the three checklists apart, each with its plan', () => {
    const titles = (['discovery', 'review', 'implementation'] as const).map(
      (k) => planChecklist(k, '2026 Tax Plan').title,
    );
    expect(titles).toEqual([
      'Discovery checklist: 2026 Tax Plan',
      'Strategy review checklist: 2026 Tax Plan',
      'Implementation checklist: 2026 Tax Plan',
    ]);
  });

  it('keeps a long plan name within a task title', () => {
    expect(planChecklist('review', 'x'.repeat(200)).title).toHaveLength(200);
  });

  it('offers discovery first until the plan goes for review', () => {
    expect(workChecklists('DRAFT')[0]).toBe('discovery');
    expect(workChecklists('IN_PROGRESS')[0]).toBe('discovery');
    expect(workChecklists('UNDER_REVIEW')[0]).toBe('review');
    expect(workChecklists('FINALIZED')[0]).toBe('review');
  });
});
