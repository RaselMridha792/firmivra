import { describe, expect, it } from 'vitest';
import { draftFromStrategy } from './opportunity-template';

const draft = {
  why: 'Bought equipment this year (synthetic).',
  basis: 'Synthetic basis.',
  data: [{ label: 'Equipment cost', value: '42,000' }],
  actions: 'Old action',
  eligibility: [{ text: 'Old check', met: true, reason: 'Old reason' }],
  documents: 'Old document',
};

describe('draftFromStrategy', () => {
  it('starts the checks, actions and documents from the strategy and keeps the reasoning', () => {
    const out = draftFromStrategy(
      {
        eligibility: ['Owns the equipment', 'Placed in service this year'],
        implementationChecklist: ['Collect the invoice', 'File the election'],
        requiredDocuments: ['Purchase invoice'],
      },
      draft,
    );
    expect(out.eligibility).toEqual([
      { text: 'Owns the equipment', met: false, reason: '' },
      { text: 'Placed in service this year', met: false, reason: '' },
    ]);
    expect(out.actions).toBe('Collect the invoice\nFile the election');
    expect(out.documents).toBe('Purchase invoice');
    expect(out).toMatchObject({ why: draft.why, basis: draft.basis, data: draft.data });
  });

  it('takes no more checks, actions or documents than an opportunity holds', () => {
    const many = Array.from({ length: 30 }, (_, i) => `Item ${i + 1}`);
    const out = draftFromStrategy(
      { eligibility: many, implementationChecklist: many, requiredDocuments: many },
      draft,
    );
    expect(out.eligibility).toHaveLength(20);
    expect(out.actions.split('\n')).toHaveLength(20);
    expect(out.documents.split('\n')).toHaveLength(20);
  });

  it('a strategy with nothing listed clears what an earlier template put in', () => {
    const out = draftFromStrategy(
      { eligibility: [], implementationChecklist: [], requiredDocuments: [] },
      draft,
    );
    expect(out).toMatchObject({ eligibility: [], actions: '', documents: '' });
  });
});
