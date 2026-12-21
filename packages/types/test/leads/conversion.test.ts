// Leads Review 3, Red-N2: what came of each kind of history in one conversion.
import { describe, expect, it } from 'vitest';
import { CONVERSION_CATEGORIES, conversionReceipt } from '../../src/index.js';

const counts = {
  campaigns: 1,
  notes: 2,
  communications: 0,
  appointments: 1,
  tasks: 0,
  documents: 3,
  intakeForms: 0,
  tags: 2,
  followUps: 2,
};
const outcome = (items: ReturnType<typeof conversionReceipt>) =>
  Object.fromEntries(items.map((i) => [i.category, [i.outcome, i.count]]));

describe('conversionReceipt', () => {
  it('lists every category once, in the form order', () => {
    const items = conversionReceipt({ carry: {}, newClient: true, counts });
    expect(items.map((i) => i.category)).toEqual([...CONVERSION_CATEGORIES]);
  });

  it('moved, nothing to move, not selected, and follow-ups that could not move', () => {
    const items = conversionReceipt({
      carry: { notes: false, tags: true },
      newClient: true,
      counts,
    });
    expect(outcome(items)).toEqual({
      contactInfo: ['MOVED', null],
      attribution: ['MOVED', 1],
      notes: ['NOT_SELECTED', null],
      communications: ['NOTHING', 0],
      appointments: ['MOVED', 1],
      tasks: ['NOTHING', 0],
      documents: ['MOVED', 3],
      intakeForms: ['NOTHING', 0],
      tags: ['MOVED', 2],
      followUps: ['NOT_MOVED', 2],
    });
    const steps = items.find((i) => i.category === 'followUps')!;
    expect(steps.detail).toContain('2 unfinished steps stay on the lead');
    const one = conversionReceipt({
      carry: {},
      newClient: true,
      counts: { ...counts, followUps: 1 },
    });
    expect(one.at(-1)!.detail).toContain('1 unfinished step stays on the lead');
    expect(items.find((i) => i.category === 'documents')!.detail).toBe(
      '3 documents filed under the client.',
    );
  });

  it('an existing client keeps its own details; no open follow-ups is nothing to move', () => {
    const items = conversionReceipt({
      carry: { contactInfo: true },
      newClient: false,
      counts: { ...counts, followUps: 0, tags: 0 },
    });
    expect(outcome(items)).toMatchObject({
      contactInfo: ['STAYED', null],
      tags: ['NOTHING', 0],
      followUps: ['NOTHING', 0],
    });
  });

  it('an older conversion says Not recorded where it cannot know, and Moved only what it counted', () => {
    // Rasel's #1943 review: rebuilt from counts, a 0 may be "not selected", an unknown client
    // may be an existing one, and tags and follow-ups were not counted at all.
    const items = conversionReceipt({
      carry: null,
      newClient: null,
      counts: { ...counts, tags: null, followUps: null },
    });
    expect(outcome(items)).toEqual({
      contactInfo: ['NOT_RECORDED', null],
      attribution: ['MOVED', 1],
      notes: ['MOVED', 2],
      communications: ['NOT_RECORDED', null],
      appointments: ['MOVED', 1],
      tasks: ['NOT_RECORDED', null],
      documents: ['MOVED', 3],
      intakeForms: ['NOT_RECORDED', null],
      tags: ['NOT_RECORDED', null],
      followUps: ['NOT_RECORDED', null],
    });
    expect(items.find((i) => i.category === 'tasks')!.detail).toMatch(/^Not recorded/);
    expect(
      outcome(
        conversionReceipt({ carry: null, newClient: null, counts: { ...counts, campaigns: 0 } }),
      ).attribution,
    ).toEqual(['NOT_RECORDED', null]);
  });
});
