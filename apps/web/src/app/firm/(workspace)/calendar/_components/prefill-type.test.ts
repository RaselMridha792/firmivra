import { describe, expect, it } from 'vitest';
import { pickPrefill, type PrefillOptions } from './prefill-type';

// Tax Planning Review 3 R07 (C02, C12): Schedule a Planning Consultation and Schedule Client
// Discussion send the Tax Planning service alone; the required Appointment Type must be
// preselected when a planning type exists, even one not linked to the service. Advisory A-04/A-10
// stays as it was.

const o: PrefillOptions = {
  types: [
    { id: 't-consult', name: 'Consultation', serviceId: null },
    { id: 't-prep', name: 'Tax Preparation', serviceId: 's-prep' },
    { id: 't-planning', name: 'Tax Planning Consultation', serviceId: null },
    { id: 't-advisory', name: 'Business Advisory Meeting', serviceId: 's-advisory' },
  ],
  services: [
    { id: 's-prep', kind: 'ANNUAL_TAX' },
    { id: 's-planning', kind: 'TAX_PLANNING' },
    { id: 's-advisory', kind: 'BUSINESS_DEVELOPMENT' },
  ],
};

describe('pickPrefill', () => {
  it('R07: the Tax Planning service alone preselects the planning type named for it', () => {
    // The observed failure: Related Service was filled, the required type stayed blank.
    expect(pickPrefill(o, { serviceId: 's-planning' })).toEqual({
      serviceId: 's-planning',
      typeId: 't-planning',
    });
  });

  it("a type linked to the chosen service wins over one named for the service's kind", () => {
    const linked: PrefillOptions = {
      ...o,
      types: [{ id: 't-own', name: 'Planning Session', serviceId: 's-planning' }, ...o.types],
    };
    expect(pickPrefill(linked, { serviceId: 's-planning' })).toEqual({
      serviceId: 's-planning',
      typeId: 't-own',
    });
  });

  it('a type of another service of the same kind fits before a merely named one', () => {
    const sibling: PrefillOptions = {
      services: [...o.services, { id: 's-planning-2', kind: 'TAX_PLANNING' }],
      types: [{ id: 't-sibling', name: 'Strategy Review', serviceId: 's-planning-2' }, ...o.types],
    };
    expect(pickPrefill(sibling, { serviceId: 's-planning' })).toEqual({
      serviceId: 's-planning',
      typeId: 't-sibling',
    });
  });

  it('Advisory A-04/A-10: a kind alone still picks that kind of type and its service', () => {
    expect(pickPrefill(o, { kind: 'BUSINESS_DEVELOPMENT' })).toEqual({
      serviceId: 's-advisory',
      typeId: 't-advisory',
    });
  });

  it('BA-01: an Advisory service preselects the type named for that very service', () => {
    const advisory: PrefillOptions = {
      types: [
        { id: 't-general', name: 'Business Advisory Meeting', serviceId: null },
        { id: 't-cash', name: 'Cash Flow Review Session', serviceId: null },
      ],
      services: [
        { id: 's-cash', kind: 'BUSINESS_DEVELOPMENT', name: 'Cash Flow Review' },
        { id: 's-growth', kind: 'BUSINESS_DEVELOPMENT', name: 'Growth Strategy' },
      ],
    };
    // Its own type wins over the general advisory one.
    expect(pickPrefill(advisory, { serviceId: 's-cash' })).toEqual({
      serviceId: 's-cash',
      typeId: 't-cash',
    });
    // A service with no type of its own still gets the advisory type, never a blank field.
    expect(pickPrefill(advisory, { serviceId: 's-growth' })).toEqual({
      serviceId: 's-growth',
      typeId: 't-general',
    });
  });

  it('BA-01: every kind of service has a type name it matches', () => {
    const kinds = [
      ['ANNUAL_TAX', 'Annual Tax Review'],
      ['QUARTERLY_TAX', 'Quarterly Estimate Call'],
      ['BOOKKEEPING', 'Bookkeeping Check-In'],
      ['PAYROLL', 'Payroll Setup'],
      ['TAX_PLANNING', 'Tax Planning Consultation'],
      ['BUSINESS_DEVELOPMENT', 'Business Advisory Meeting'],
    ] as const;
    for (const [kind, name] of kinds) {
      const one: PrefillOptions = {
        types: [{ id: 't', name, serviceId: null }],
        services: [{ id: 's', kind }],
      };
      expect(pickPrefill(one, { serviceId: 's' }).typeId, kind).toBe('t');
    }
  });

  it('nothing fits: the chosen service is kept and the type stays unchosen', () => {
    const bare: PrefillOptions = {
      types: [{ id: 't-consult', name: 'Consultation', serviceId: null }],
      services: [{ id: 's-planning', kind: 'TAX_PLANNING' }],
    };
    expect(pickPrefill(bare, { serviceId: 's-planning' })).toEqual({
      serviceId: 's-planning',
      typeId: null,
    });
    expect(pickPrefill(bare, {})).toEqual({ serviceId: '', typeId: null });
  });
});
