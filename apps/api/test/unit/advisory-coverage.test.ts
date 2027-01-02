import {
  ADVISORY_FOCUS_CATEGORIES,
  ADVISORY_OFFERINGS,
  coverageKey,
  coverageOf,
} from '@firmivra/types';
import { describe, expect, it } from 'vitest';

const id = (n: number) => `0199c0b0-0e20-7000-8000-${String(n).padStart(12, '0')}`;

describe('BA-09 service coverage', () => {
  it('has nine focus categories and fourteen offerings, each mapped to one of the nine', () => {
    expect(ADVISORY_FOCUS_CATEGORIES).toHaveLength(9);
    expect(ADVISORY_OFFERINGS).toHaveLength(14);
    for (const o of ADVISORY_OFFERINGS) expect(ADVISORY_FOCUS_CATEGORIES).toContain(o.focus);
    // EIN, banking readiness and compliance stay offerings of their own.
    const names = ADVISORY_OFFERINGS.map((o) => o.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'EIN & Registration Support',
        'Business Banking Readiness',
        'Compliance & Business Readiness',
      ]),
    );
  });

  it('compares names ignoring case, punctuation and "&" against "and"', () => {
    expect(coverageKey('Branding and Website')).toBe(coverageKey('Branding & Website'));
    expect(coverageKey('  business-PLANNING ')).toBe(coverageKey('Business Planning'));
    expect(coverageKey('Operations')).not.toBe(coverageKey('Operational Efficiency'));
  });

  it('marks an empty catalog as all missing', () => {
    const c = coverageOf([], [], true);
    expect(c.missing).toBe(23);
    expect(c.categories.every((r) => r.state === 'MISSING' && r.categoryId === null)).toBe(true);
    expect(c.offerings.every((r) => r.state === 'MISSING' && r.serviceId === null)).toBe(true);
    expect(c.canManage).toBe(true);
  });

  it('finds the firm’s own records, with their names, states and categories', () => {
    const categories = [
      { id: id(1), name: 'Branding and Website', archived: false },
      { id: id(2), name: 'Staffing', archived: true },
      { id: id(3), name: 'Growth Strategy', archived: false },
    ];
    const services = [
      { id: id(11), name: 'Logo and Brand Identity', active: true, categoryId: id(1) },
      { id: id(12), name: 'Staffing & Organization', active: false, categoryId: id(2) },
      { id: id(13), name: 'Marketing & Sales Strategy', active: true, categoryId: null },
    ];
    const c = coverageOf(categories, services, false);
    const cat = (name: string) =>
      c.categories.find((r) => coverageKey(r.name) === coverageKey(name));
    const off = (name: string) =>
      c.offerings.find((r) => coverageKey(r.name) === coverageKey(name));
    expect(cat('Branding & Website')).toEqual({
      name: 'Branding and Website',
      state: 'ACTIVE',
      categoryId: id(1),
      services: 1,
    });
    expect(cat('Staffing')?.state).toBe('INACTIVE');
    expect(cat('Growth Strategy')).toMatchObject({ state: 'ACTIVE', services: 0 });
    expect(off('Logo & Brand Identity')).toMatchObject({
      name: 'Logo and Brand Identity',
      state: 'ACTIVE',
      category: 'Branding and Website',
      focus: 'Branding & Website',
    });
    // An archived category is shown as none (General Advisory).
    expect(off('Staffing & Organization')).toMatchObject({ state: 'INACTIVE', category: null });
    expect(off('Marketing & Sales Strategy')).toMatchObject({ state: 'ACTIVE', category: null });
    expect(c.missing).toBe(23 - 3 - 3);
    expect(c.canManage).toBe(false);
  });

  it('prefers a live record over an archived one with the same name', () => {
    const c = coverageOf(
      [
        { id: id(1), name: 'Operations', archived: true },
        { id: id(2), name: 'operations', archived: false },
      ],
      [],
      true,
    );
    expect(c.categories.find((r) => r.categoryId === id(2))?.state).toBe('ACTIVE');
  });
});
