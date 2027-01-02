import type { AdvisoryServiceOption } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { catalogMatches } from './catalog-matches';

const option = (
  name: string,
  packages: string[],
  category: string | null,
  description: string | null = null,
): AdvisoryServiceOption => ({
  serviceId: `00000000-0000-7000-8000-${String(name.length).padStart(12, '0')}`,
  name,
  description,
  packages,
  referralOnly: false,
  category: category ? { id: '00000000-0000-7000-8000-000000000001', name: category } : null,
});
const catalog = [
  option('Business Plan Development', ['Growth Package'], 'Business Planning'),
  option('Cash Flow Forecasting', ['Growth Package', 'Finance Starter'], 'Financial Strategy'),
  option('Brand Identity', [], null, 'Logo and brand plan'),
];

describe('catalogMatches (BA-05)', () => {
  it('offers the services and packages that match, a name starting with the words first', () => {
    const got = catalogMatches(catalog, 'plan');
    expect(got.map((m) => [m.kind, m.name])).toEqual([
      ['service', 'Brand Identity'],
      ['service', 'Business Plan Development'],
    ]);
    expect(catalogMatches(catalog, 'growth')).toEqual([
      {
        kind: 'package',
        name: 'Growth Package',
        category: 'Business Planning',
        detail: 'Package: Business Plan Development, Cash Flow Forecasting',
      },
    ]);
    expect(catalogMatches(catalog, 'cash')[0]).toEqual({
      kind: 'service',
      name: 'Cash Flow Forecasting',
      category: 'Financial Strategy',
      detail: 'In Growth Package, Finance Starter',
    });
  });

  it('offers nothing for nothing typed or no match, so a custom entry is kept', () => {
    expect(catalogMatches(catalog, '  ')).toEqual([]);
    expect(catalogMatches(catalog, 'succession')).toEqual([]);
  });

  it('keeps to the limit', () => {
    expect(catalogMatches(catalog, 'a', 2)).toHaveLength(2);
  });
});
