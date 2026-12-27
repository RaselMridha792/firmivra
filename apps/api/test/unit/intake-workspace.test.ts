// R55: the Intake Forms builder's conversion to the form engine's definition, and Export PDF.
import { describe, expect, it } from 'vitest';
import { INTAKE_FORMS, IntakeFormDefinition, intakeFields } from '@firmivra/types';
import { publishable, toDefinition } from '../../src/intake-workspace/form-builder.js';
import { answerLines, renderIntakePdf } from '../../src/intake-workspace/intake-pdf.js';
import { maskEmail } from '../../src/intake-workspace/intake-send.service.js';
import { reminderDays } from '../../src/intake-workspace/intake-settings.service.js';
import { sectionsOf } from '../../src/intake-workspace/workspace.common.js';

const META = { key: 'ANNUAL_TAX' as const, version: 2, title: 'Fake form' };

const basic = {
  title: 'Fake form',
  sections: [
    {
      key: 'about',
      title: 'About you',
      questions: [
        { key: 'fullName', type: 'SHORT_ANSWER' as const, label: 'Full name', required: true },
        {
          key: 'filing',
          type: 'MULTIPLE_CHOICE' as const,
          label: 'Filing status',
          required: false,
          options: ['Single', 'Married filing jointly'],
        },
        {
          key: 'spouse',
          type: 'SHORT_ANSWER' as const,
          label: 'Spouse name',
          required: false,
          showIf: { questionKey: 'filing', equals: 'Married filing jointly' },
        },
        { key: 'w2', type: 'FILE_UPLOAD' as const, label: 'W-2', required: true },
        {
          key: 'note',
          type: 'INSTRUCTION_TEXT' as const,
          label: 'Note',
          help: 'Fake help',
          required: false,
        },
      ],
    },
  ],
};

describe('form builder: sections to the engine', () => {
  it('builds a definition the engine accepts, with option codes and a condition on the code', () => {
    const stored = toDefinition(basic, null);
    const def = publishable(stored, META);
    expect(IntakeFormDefinition.safeParse(def).success).toBe(true);
    const fields = def.steps[0]!.sections[0]!.fields;
    const filing = fields.find((f) => f.key === 'filing');
    expect(filing && 'options' in filing ? filing.options.map((o) => o.value) : []).toEqual([
      'SINGLE',
      'MARRIED_FILING_JOINTLY',
    ]);
    expect(fields.find((f) => f.key === 'spouse')?.showIf).toEqual({
      field: 'filing',
      equals: 'MARRIED_FILING_JOINTLY',
    });
  });

  it('reads back as the same sections, the condition shown by its label', () => {
    const back = sectionsOf(toDefinition(basic, null));
    expect(back[0]!.questions.map((q) => [q.key, q.type])).toEqual([
      ['fullName', 'SHORT_ANSWER'],
      ['filing', 'MULTIPLE_CHOICE'],
      ['spouse', 'SHORT_ANSWER'],
      ['w2', 'FILE_UPLOAD'],
      ['note', 'INSTRUCTION_TEXT'],
    ]);
    expect(back[0]!.questions[2]!.showIf).toEqual({
      questionKey: 'filing',
      equals: 'Married filing jointly',
    });
  });

  it('keeps what the builder does not show when a built-in form is saved back unchanged', () => {
    const builtIn = INTAKE_FORMS.ANNUAL_TAX!;
    const sections = sectionsOf(builtIn);
    const stored = toDefinition({ title: builtIn.title, sections }, builtIn);
    const def = publishable(stored, META);
    const before = builtIn.steps.flatMap((s) => s.sections.flatMap((c) => c.fields));
    const after = def.steps.flatMap((s) => s.sections.flatMap((c) => c.fields));
    expect(after.map((f) => [f.key, f.type])).toEqual(before.map((f) => [f.key, f.type]));
  });

  // Intake guide A (#74): saving a built-in form in the builder regrouped it into up to 10 steps
  // ("Step 1 of 9") and lost its step headings and the conditions the builder can't show.
  it.each(Object.keys(INTAKE_FORMS))('saves the built-in %s back with its own steps', (key) => {
    const builtIn = INTAKE_FORMS[key as keyof typeof INTAKE_FORMS]!;
    const stored = toDefinition({ title: builtIn.title, sections: sectionsOf(builtIn) }, builtIn);
    const def = publishable(stored, { ...META, key: builtIn.key });
    expect(def.steps).toEqual(builtIn.steps);
  });

  it('puts a new section of a built-in form in the step of the section above it', () => {
    const builtIn = INTAKE_FORMS.QUARTERLY_TAX!;
    const sections = sectionsOf(builtIn);
    const at = sections.findIndex((s) => s.key === 'grossReceipts');
    const added = {
      key: 'extraNotes',
      title: 'Extra notes',
      questions: [{ key: 'extra', type: 'PARAGRAPH' as const, label: 'Extra', required: false }],
    };
    const stored = toDefinition(
      {
        title: builtIn.title,
        sections: [...sections.slice(0, at + 1), added, ...sections.slice(at + 1)],
      },
      builtIn,
    );
    expect(stored.steps.map((s) => s.key)).toEqual(builtIn.steps.map((s) => s.key));
    const home = stored.steps.find((s) => s.sections.some((c) => c['key'] === 'grossReceipts'))!;
    const keys = home.sections.map((c) => c['key']);
    expect(keys.indexOf('extraNotes')).toBe(keys.indexOf('grossReceipts') + 1);
  });

  // #74 review (Dec 17): a kept condition whose field the admin deleted used to make every save
  // FORM_INCOMPLETE, with nothing the builder could fix.
  it('drops a kept condition, and a group’s rows-from, when the field it reads is deleted', () => {
    const builtIn = INTAKE_FORMS.QUARTERLY_TAX!;
    const gone = new Set(['jurisdictions', 'jurisdictionStates']);
    const sections = sectionsOf(builtIn).map((s) => ({
      ...s,
      questions: s.questions.filter((q) => !gone.has(q.key)),
    }));
    const stored = toDefinition({ title: builtIn.title, sections }, builtIn);
    const def = publishable(stored, { ...META, key: builtIn.key });
    const fields = def.steps.flatMap((s) => s.sections.flatMap((c) => c.fields));
    expect(fields.some((f) => gone.has(f.key))).toBe(false);
    const reads = JSON.stringify(def.steps);
    expect(reads).not.toContain('"jurisdictionStates"');
    expect(reads).not.toContain('"jurisdictions"');
    // A condition on a field still there is kept.
    const kept = toDefinition({ title: builtIn.title, sections: sectionsOf(builtIn) }, builtIn);
    expect(JSON.stringify(kept.steps)).toContain('"rowsFrom":{"field":"jurisdictionStates"');
  });

  // Intake guide B BK-02.1: the documents are optional while the client answers "later".
  it('drops an upload’s optionalWhen when its question or its answer is gone, and keeps it otherwise', () => {
    const builtIn = INTAKE_FORMS.BOOKKEEPING!;
    type Questions = ReturnType<typeof sectionsOf>[number]['questions'];
    const edited = (change: (q: Questions[number]) => Questions) => {
      const sections = sectionsOf(builtIn)
        .map((s) => ({ ...s, questions: s.questions.flatMap(change) }))
        .filter((s) => s.questions.length > 0);
      const stored = toDefinition({ title: builtIn.title, sections }, builtIn);
      return publishable(stored, { ...META, key: builtIn.key });
    };
    const optional = (def: ReturnType<typeof edited>) =>
      def.steps
        .flatMap((s) => s.sections.flatMap((c) => c.fields))
        .filter((f) => f.type === 'upload' && f.optionalWhen)
        .map((f) => f.key);

    expect(optional(edited((q) => [q]))).toEqual([
      'formationDocument',
      'einDocument',
      'lastYearReturn',
    ]);
    // The question deleted, with the note the builder shows as depending on it.
    expect(
      optional(
        edited((q) => (['documentsTiming', 'documentsLaterNote'].includes(q.key) ? [] : [q])),
      ),
    ).toEqual([]);
    // The "later" answer reworded: it is a new answer, with a code of its own.
    expect(
      optional(
        edited((q) => {
          if (q.key === 'documentsLaterNote') return [];
          if (q.key !== 'documentsTiming') return [q];
          return [
            { ...q, options: (q.options ?? []).map((o) => (/later/i.test(o) ? 'Not today' : o)) },
          ];
        }),
      ),
    ).toEqual([]);
  });

  it('a section moved past another step’s sections stays where it was moved', () => {
    const builtIn = INTAKE_FORMS.QUARTERLY_TAX!;
    const sections = sectionsOf(builtIn);
    const firstStep = builtIn.steps[0]!.sections.map((c) => c.key);
    const moved = sections.find((s) => s.key === firstStep[0])!;
    // The first step's first section, moved to the very end.
    const stored = toDefinition(
      { title: builtIn.title, sections: [...sections.filter((s) => s !== moved), moved] },
      builtIn,
    );
    const withSections = stored.steps.filter((s) => s.sections.length > 0);
    const lastKeys = withSections.at(-1)!.sections.map((c) => c['key']);
    expect(lastKeys.at(-1)).toBe(moved.key);
    expect(stored.steps[0]!.sections.map((c) => c['key'])).not.toContain(moved.key);
    // Moved up into the first step, it stays there too.
    const lastStep = builtIn.steps.filter((s) => s.sections.length > 0).at(-1)!;
    const up = sections.find((s) => s.key === lastStep.sections.at(-1)!.key)!;
    const again = toDefinition(
      { title: builtIn.title, sections: [up, ...sections.filter((s) => s !== up)] },
      builtIn,
    );
    expect(again.steps[0]!.sections[0]!['key']).toBe(up.key);
  });

  it('a section break starts a new section', () => {
    const stored = toDefinition(
      {
        title: 'x',
        sections: [
          {
            key: 'one',
            title: 'One',
            questions: [
              { key: 'a', type: 'SHORT_ANSWER', label: 'A', required: false },
              { key: 'brk', type: 'SECTION_BREAK', label: 'Income', required: false },
              { key: 'b', type: 'CURRENCY', label: 'B', required: false },
            ],
          },
        ],
      },
      null,
    );
    expect(stored.steps[0]!.sections.map((s) => s['title'])).toEqual(['One', 'Income']);
  });

  it('more than ten sections share the ten steps', () => {
    const sections = Array.from({ length: 23 }, (_, i) => ({
      key: `s${String(i)}`,
      title: `S${String(i)}`,
      questions: [{ key: `q${String(i)}`, type: 'YES_NO' as const, label: 'Q', required: false }],
    }));
    const def = publishable(toDefinition({ title: 'x', sections }, null), META);
    expect(def.steps.length).toBeLessThanOrEqual(10);
    expect(def.steps.flatMap((s) => s.sections)).toHaveLength(23);
  });

  it('Require all questions makes every question required', () => {
    const stored = toDefinition({ ...basic, settings: { requireAllQuestions: true } }, null);
    const fields = stored.steps[0]!.sections[0]!['fields'] as { required: boolean; type: string }[];
    expect(fields.filter((f) => f.type !== 'info').every((f) => f.required)).toBe(true);
  });

  it('refuses a signature question and an incomplete form', () => {
    expect(() =>
      toDefinition(
        {
          title: 'x',
          sections: [
            {
              key: 'a',
              title: 'A',
              questions: [{ key: 'sig', type: 'SIGNATURE', label: 'Sign', required: true }],
            },
          ],
        },
        null,
      ),
    ).toThrow(/signed when it is submitted/);
    const noOptions = toDefinition(
      {
        title: 'x',
        sections: [
          {
            key: 'a',
            title: 'A',
            questions: [{ key: 'pick', type: 'DROPDOWN', label: 'Pick', required: false }],
          },
        ],
      },
      null,
    );
    expect(() => publishable(noOptions, META)).toThrow(/Add an option/);
    expect(() => publishable(toDefinition({ title: 'x', sections: [] }, null), META)).toThrow(
      /at least one question/,
    );
  });

  it('keeps the description and settings, and earlier settings not sent', () => {
    const first = toDefinition(
      { ...basic, description: 'Fake description', settings: { expiresAfterDays: 9 } },
      null,
    );
    const second = toDefinition({ title: 'y', settings: { showProgressBar: false } }, first);
    expect(second.subtitle).toBe('Fake description');
    // Intake 1: Require e-signature defaults off unless the form or prior settings enable it.
    expect(second.formSettings).toEqual({
      expiresAfterDays: 9,
      showProgressBar: false,
      requireSignature: false,
    });
    expect(second.steps).toEqual(first.steps);
  });
});

describe('Export PDF', () => {
  it('renders the answers, masked numbers and file names as a PDF', async () => {
    const def = INTAKE_FORMS.ANNUAL_TAX!;
    const bytes = await renderIntakePdf({
      definition: { ...def, key: 'ANNUAL_TAX', version: 1 },
      answers: { firstName: 'Fake ☃ Name' },
      files: [{ fileName: 'fake-w2.pdf', intakeSlot: 'w2' }],
      header: {
        title: 'Annual Tax Intake',
        recipient: 'Fake Client',
        status: 'SUBMITTED',
        sentAt: '2026-10-01T00:00:00.000Z',
        submittedAt: null,
      },
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });

  it("BD-02.3: says states, months and choices as the client's review does", () => {
    const line = (form: 'BUSINESS_DEVELOPMENT' | 'BOOKKEEPING', key: string, value: unknown) =>
      answerLines(
        intakeFields(INTAKE_FORMS[form]!).find((f) => f.key === key)!,
        value,
        [],
      );
    expect(line('BUSINESS_DEVELOPMENT', 'primaryState', 'GA')).toEqual(['Georgia']);
    expect(line('BUSINESS_DEVELOPMENT', 'registeredAgentStates', ['GA', 'AL'])).toEqual([
      'Georgia, Alabama',
    ]);
    expect(line('BUSINESS_DEVELOPMENT', 'businessTaxYear', 'FISCAL')).toEqual(['Fiscal year']);
    expect(line('BUSINESS_DEVELOPMENT', 'fiscalYearEndMonth', 'JUN')).toEqual(['June']);
    expect(line('BUSINESS_DEVELOPMENT', 'accountingMethod', 'CASH')).toEqual(['Cash']);
    expect(line('BOOKKEEPING', 'startMonth', '2026-06')).toEqual(['06/2026']);
  });
});

describe('maskEmail', () => {
  it('shows the first letter and the domain only', () => {
    expect(maskEmail('dana@example.test')).toBe('d***@example.test');
    expect(maskEmail(null)).toBe('');
  });
});

describe('the old reminder day columns (I8)', () => {
  it('follow the minutes, rounded up to days, the final after the first and within their rules', () => {
    expect(reminderDays(4320, 10080)).toEqual({ firstReminderDays: 3, finalReminderDays: 7 });
    expect(reminderDays(5, 10)).toEqual({ firstReminderDays: 1, finalReminderDays: 2 });
    expect(reminderDays(30, 1440)).toEqual({ firstReminderDays: 1, finalReminderDays: 2 });
    expect(reminderDays(1441, 2880)).toEqual({ firstReminderDays: 2, finalReminderDays: 3 });
    expect(reminderDays(43200, 86400)).toEqual({ firstReminderDays: 30, finalReminderDays: 60 });
    expect(reminderDays(43200, 43260)).toEqual({ firstReminderDays: 30, finalReminderDays: 31 });
  });
});
