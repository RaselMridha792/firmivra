// Tax Planning Review 3 (R02): reading a stored plan layout. What the API saves comes back as it
// was; a layout written without the format number (the seed) is the first format; anything else
// reads as the default layout instead of failing the plan's document. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_LAYOUT, type PlanLayout } from '@firmivra/types';
import { layoutOf, storedLayout } from '../../src/tax-planning/plan-layout.js';

// The seed's box id (seed-r38 id(227)).
const BOX_ID = '00000000-0000-4d38-8000-000000000227';

const layout: PlanLayout = {
  logo: 'left',
  margins: 'normal',
  texts: { notesHeading: 'Notes for this plan' },
  boxes: [
    {
      id: BOX_ID,
      page: 1,
      x: 72,
      y: 640,
      width: 300,
      text: 'Review with the client before year end (sample).',
    },
  ],
  pictures: [],
};

describe('layoutOf', () => {
  it('reads back what the API stored', () => {
    expect(layoutOf(storedLayout(layout))).toEqual(layout);
  });

  it('reads a layout stored without the format number (as the seed writes it)', () => {
    expect(layoutOf(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
  });

  it('reads another format, or content that fails the check, as the default layout', () => {
    expect(layoutOf({ ...storedLayout(layout), v: 2 })).toEqual(DEFAULT_PLAN_LAYOUT);
    expect(layoutOf({ ...layout, logo: 'top' })).toEqual(DEFAULT_PLAN_LAYOUT);
    expect(layoutOf({ ...layout, extra: true })).toEqual(DEFAULT_PLAN_LAYOUT);
    expect(layoutOf(null)).toEqual(DEFAULT_PLAN_LAYOUT);
    expect(layoutOf([layout])).toEqual(DEFAULT_PLAN_LAYOUT);
    expect(layoutOf('layout')).toEqual(DEFAULT_PLAN_LAYOUT);
  });
});
