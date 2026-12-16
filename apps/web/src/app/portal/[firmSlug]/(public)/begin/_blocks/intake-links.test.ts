import type { IntakeLink } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { shownLinks } from './intake-links';

const links: IntakeLink[] = [
  { label: 'Publication 501, current edition', href: 'https://www.irs.gov/publications/p501' },
  {
    label: 'Publication 501 for {taxYear}',
    href: 'https://www.irs.gov/pub/irs-prior/p501--{taxYear}.pdf',
    pastYearOnly: true,
  },
];
const filling = (year: string | null) => (text: string) =>
  year === null ? text : text.replaceAll('{taxYear}', year);

describe('shownLinks (Intake guide A AT-06.1)', () => {
  it("adds the chosen past year's own edition, filled in", () => {
    expect(shownLinks(links, filling('2025'), 2026)).toEqual([
      { label: 'Publication 501, current edition', href: 'https://www.irs.gov/publications/p501' },
      {
        label: 'Publication 501 for 2025',
        href: 'https://www.irs.gov/pub/irs-prior/p501--2025.pdf',
      },
    ]);
  });

  it('links only the current edition for this year, and before a year is chosen', () => {
    for (const year of ['2026', null]) {
      expect(shownLinks(links, filling(year), 2026).map((l) => l.href)).toEqual([
        'https://www.irs.gov/publications/p501',
      ]);
    }
  });
});
