import { describe, expect, it } from 'vitest';
import { TEMPLATE_CSV, readTemplateCsv, rowProblem, toSections, typeOf } from './template-import';

describe('template import (Intake Forms Review 3, R2-24c)', () => {
  it('reads the sample into two sections of builder questions', () => {
    const { rows, error } = readTemplateCsv(TEMPLATE_CSV);
    expect(error).toBeUndefined();
    expect(rows.map(rowProblem)).toEqual([null, null, null, null]);
    const { sections } = toSections(rows);
    expect(sections.map((s) => [s.key, s.title, s.questions.length])).toEqual([
      ['section1', 'About you', 2],
      ['section2', 'Documents', 2],
    ]);
    expect(sections[0]!.questions[1]).toEqual({
      key: 'q2',
      type: 'DROPDOWN',
      label: 'Filing status',
      help: null,
      required: true,
      options: ['Single', 'Married filing jointly', 'Head of household'],
    });
    expect(sections[1]!.questions[0]).toMatchObject({ type: 'FILE_UPLOAD', required: false });
  });

  it('says why a row cannot map, and leaves it out until corrected', () => {
    const { rows } = readTemplateCsv(
      'Section,Question,Type,Options\nA,Pick,Dropdown,\nA,Odd,Hologram,\n,No section,Text,\nA,,Text,',
    );
    expect(rows.map(rowProblem)).toEqual([
      'Add the choices in Options, separated by |.',
      '"Hologram" is not a question type: choose one.',
      'Add the section name.',
      'Add the question.',
    ]);
    expect(toSections(rows).sections).toEqual([]);
    const fixed = rows.map((r) => (r.line === 3 ? { ...r, type: typeOf('Paragraph') } : r));
    expect(toSections(fixed).sections[0]!.questions).toEqual([
      expect.objectContaining({ label: 'Odd', type: 'PARAGRAPH' }),
    ]);
  });

  it('refuses a file without the columns or rows it needs', () => {
    expect(readTemplateCsv('Name,Kind\nx,y').error).toMatch(/Section, Question and Type/);
    expect(readTemplateCsv('Section,Question,Type').error).toMatch(/no question rows/);
  });
});
