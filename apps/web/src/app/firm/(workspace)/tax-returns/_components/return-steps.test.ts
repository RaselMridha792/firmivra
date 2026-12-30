import { describe, expect, it } from 'vitest';
import { partFor, templateParts } from './return-steps';

describe('a template’s steps for a return’s checklist (Templates Review 3 M10)', () => {
  const sections = [
    { title: 'Preparation', items: ['Enter W-2 income'] },
    { title: 'Partner review', items: ['Read every note'] },
  ];

  it('offers a Tax Workflow template by its sections', () => {
    expect(templateParts({ structure: { sections }, linkedTemplate: null, body: '' })).toEqual(
      sections,
    );
  });

  it('offers a Task template’s own lines as one part, and nothing for an empty one', () => {
    const task = { structure: null, linkedTemplate: null };
    expect(templateParts({ ...task, body: 'One\nTwo' })).toEqual([
      { title: 'Steps', items: ['One', 'Two'] },
    ]);
    expect(templateParts({ ...task, body: '' })).toEqual([]);
  });

  it('starts with the section named after the checklist, else with every section', () => {
    expect(partFor('PREPARATION', sections)).toBe('0');
    expect(partFor('REVIEW', sections)).toBe('1');
    expect(partFor('REVIEW', [{ title: 'Preview' }])).toBe('all');
  });
});
