import { describe, expect, it } from 'vitest';
import { PlanningClientRow, TAX_PLAN_ENTITY_PRESETS, entityPresetFor } from '../../src/index.js';

// Tax Planning Review 3 (R13): a new plan's entity preset from the client's own entity type in
// Clients, only when it maps one-to-one.
describe('entityPresetFor', () => {
  it('an Individual client is Individual, whatever its record says', () => {
    expect(entityPresetFor('INDIVIDUAL', null)).toBe('Individual');
    expect(entityPresetFor('INDIVIDUAL', 'LLC')).toBe('Individual');
  });

  it("maps each of Clients' entity types that stands for exactly one preset", () => {
    expect(entityPresetFor('BUSINESS', 'Sole Proprietorship')).toBe('Sole Proprietor');
    expect(entityPresetFor('BUSINESS', 'LLC')).toBe('LLC');
    expect(entityPresetFor('BUSINESS', 'S Corporation')).toBe('S Corp');
    expect(entityPresetFor('BUSINESS', 'C Corporation')).toBe('C Corp');
    expect(entityPresetFor('BUSINESS', 'Partnership')).toBe('Partnership');
  });

  it('ignores case and spacing, and takes a value that already is a preset', () => {
    expect(entityPresetFor('BUSINESS', '  s   corporation ')).toBe('S Corp');
    expect(entityPresetFor('BUSINESS', 'c corp')).toBe('C Corp');
    expect(entityPresetFor('BUSINESS', 'Sole Proprietor')).toBe('Sole Proprietor');
  });

  it('gives nothing where the type maps to no single preset: the staff member picks', () => {
    for (const type of [
      null,
      undefined,
      '',
      '   ',
      'Professional Corporation',
      'Nonprofit',
      'Other',
      'Family trust',
      'Individual',
    ]) {
      expect(entityPresetFor('BUSINESS', type)).toBeNull();
    }
    expect(entityPresetFor('SOMETHING_ELSE', 'LLC')).toBeNull();
  });

  it('only ever gives one of the presets', () => {
    for (const type of ['LLC', 'S Corporation', 'C Corporation', 'Partnership']) {
      expect(TAX_PLAN_ENTITY_PRESETS).toContain(entityPresetFor('BUSINESS', type));
    }
  });
});

describe('PlanningClientRow', () => {
  const row = {
    client: {
      id: '0199c0e0-0a00-7000-8000-000000000001',
      name: 'Fake Client LLC',
      accountType: 'BUSINESS',
      email: null,
      phone: null,
    },
    entityLabel: 'Business',
    planId: null,
    planName: null,
    planYear: null,
    status: null,
    nextAppointmentAt: null,
    potentialSavingsCents: null,
    assignedTo: null,
    openOpportunities: 0,
  };

  it('takes the status note and the entity preset, and an answer without them', () => {
    expect(PlanningClientRow.parse(row)).not.toHaveProperty('entityPreset');
    const parsed = PlanningClientRow.parse({
      ...row,
      statusConflict: 'This plan shows Implemented, but nothing is recorded.',
      entityPreset: 'LLC',
      plans: [
        {
          id: '0199c0e0-0a00-7000-8000-000000000002',
          name: 'Fake plan',
          planYear: 2026,
          status: 'IMPLEMENTED',
          version: 0,
          statusConflict: 'This plan shows Implemented, but nothing is recorded.',
        },
      ],
    });
    expect(parsed.entityPreset).toBe('LLC');
    expect(parsed.statusConflict).toContain('Implemented');
    expect(parsed.plans?.[0]?.statusConflict).toContain('Implemented');
  });
});
