import { describe, expect, it } from 'vitest';
import {
  BookkeepingCustomDefinition,
  SaveBookkeepingCustomDefinitionRequest,
} from '../../src/index.js';

// Bookkeeping Review 3 (Flow-N11): a Custom report's definition. Synthetic data only.

const id = '0199c0f0-b960-7000-8000-000000000001';
const ok = {
  name: 'Fake lender P&L',
  sections: ['INCOME', 'EXPENSES'],
  filters: { accountIds: [], categoryIds: [id] },
  notes: 'Fake: for the lender.',
};

describe('SaveBookkeepingCustomDefinitionRequest', () => {
  it('takes a title, sections, filters and notes', () => {
    expect(SaveBookkeepingCustomDefinitionRequest.parse(ok)).toMatchObject(ok);
    expect(
      SaveBookkeepingCustomDefinitionRequest.parse({ ...ok, filters: {}, notes: undefined })
        .filters,
    ).toEqual({ accountIds: [], categoryIds: [] });
  });

  it('refuses no section, a section twice, an unknown section and a blank title', () => {
    for (const bad of [
      { ...ok, sections: [] },
      { ...ok, sections: ['INCOME', 'INCOME'] },
      { ...ok, sections: ['BALANCE'] },
      { ...ok, name: '  ' },
      { ...ok, filters: { accountIds: [id, id], categoryIds: [] } },
      { ...ok, filters: { accountIds: ['not-a-uuid'], categoryIds: [] } },
      { ...ok, extra: true },
    ])
      expect(SaveBookkeepingCustomDefinitionRequest.safeParse(bad).success).toBe(false);
  });
});

describe('BookkeepingCustomDefinition', () => {
  it('reads a stored definition with defaults', () => {
    expect(BookkeepingCustomDefinition.parse({ sections: ['BY_ACCOUNT'], filters: {} })).toEqual({
      sections: ['BY_ACCOUNT'],
      filters: { accountIds: [], categoryIds: [] },
      notes: null,
    });
  });
});
