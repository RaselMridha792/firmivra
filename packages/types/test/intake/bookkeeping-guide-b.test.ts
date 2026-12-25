import { describe, expect, it } from 'vitest';
import {
  BOOKKEEPING_FORM,
  checkIntakeAnswers,
  IntakeFormDefinition,
  intakeFields,
  outstandingDocuments,
} from '../../src/index.js';

// Intake guide B: Bookkeeping rows (BK). Synthetic answers only.

const form = BOOKKEEPING_FORM;
const check = (answers: Record<string, unknown>, uploads: Record<string, number> = {}) => {
  const result = checkIntakeAnswers(form, answers, {
    mode: 'submit',
    today: '2026-10-08',
    uploads,
  });
  return { ...result, paths: result.issues.map((i) => i.path.join('.')) };
};

describe('BK-01.1 no expenses yet', () => {
  it('continues with "No expenses yet", and with no category chosen', () => {
    const none = check({ commonExpenses: ['NONE'] });
    expect(none.paths).not.toContain('commonExpenses');
    expect(none.answers['commonExpenses']).toEqual(['NONE']);
    expect(check({}).paths).not.toContain('commonExpenses');
    expect(check({}).paths).not.toContain('assets');
  });

  it('does not take it together with an expense', () => {
    expect(check({ commonExpenses: ['NONE', 'RENT'] }).paths).toContain('commonExpenses');
  });
});

describe('BK-02.1 documents now or later', () => {
  const documents = ['formationDocument', 'einDocument', 'lastYearReturn'];
  const missing = (answers: Record<string, unknown>, uploads: Record<string, number> = {}) =>
    check(answers, uploads).paths.filter((p) => documents.includes(p));

  it('is a valid definition, and the choice is required', () => {
    expect(IntakeFormDefinition.safeParse(form).success).toBe(true);
    expect(check({}).paths).toContain('documentsTiming');
  });

  it('needs the documents now, and none of them later', () => {
    expect(missing({ documentsTiming: 'NOW' })).toEqual(documents);
    expect(missing({ documentsTiming: 'NOW' }, { einDocument: 1 })).toEqual([
      'formationDocument',
      'lastYearReturn',
    ]);
    expect(missing({ documentsTiming: 'LATER' })).toEqual([]);
  });

  it('refuses a condition on a field that is not earlier in the form', () => {
    const broken = structuredClone(form);
    for (const s of broken.steps.flatMap((step) => step.sections)) {
      for (const f of s.fields) {
        if (f.type === 'upload' && f.optionalWhen) f.optionalWhen = { field: 'nope', equals: 'X' };
      }
    }
    expect(IntakeFormDefinition.safeParse(broken).success).toBe(false);
  });
});

describe('BK-02.2 outstanding documents', () => {
  const list = (answers: Record<string, unknown>, received: string[] = []) =>
    outstandingDocuments(form, answers, new Set(received)).map((d) => [d.key, d.reason]);

  it('lists what the client provides later, in the form order, until its file arrives', () => {
    const later = { documentsTiming: 'LATER' };
    expect(list(later)).toEqual([
      ['formationDocument', null],
      ['einDocument', null],
      ['lastYearReturn', null],
    ]);
    expect(list(later, ['einDocument'])).toEqual([
      ['formationDocument', null],
      ['lastYearReturn', null],
    ]);
    expect(list(later, ['formationDocument', 'einDocument', 'lastYearReturn'])).toEqual([]);
  });

  it("keeps a document the client doesn't have, with the reason, and drops it once uploaded", () => {
    const answers = { einDocument: { notAvailable: true, reason: ' Waiting for the IRS ' } };
    const [, ein] = outstandingDocuments(form, answers, new Set());
    expect(ein).toEqual({
      key: 'einDocument',
      label: 'Business EIN Document',
      notAvailable: true,
      reason: 'Waiting for the IRS',
    });
    expect(list(answers, ['einDocument']).map(([key]) => key)).not.toContain('einDocument');
  });

  it('never lists an optional or a hidden document', () => {
    const keys = list({ hasInventory: false }).map(([key]) => key);
    expect(keys).not.toContain('supportingDocuments');
    expect(keys).not.toContain('inventoryRecords');
    // A reason left behind on a question the answers now hide.
    const hidden = { inventoryRecords: { notAvailable: true, reason: 'None' } };
    expect(list({ ...hidden, hasInventory: false }).map(([k]) => k)).not.toContain(
      'inventoryRecords',
    );
    expect(list({ ...hidden, hasInventory: true })).toContainEqual(['inventoryRecords', 'None']);
  });
});

describe('BK-03.1 cleanup scope', () => {
  it('keeps the start and catch-up questions and asks about cleanup on its own', () => {
    const history = form.steps.flatMap((s) => s.sections).find((s) => s.key === 'history');
    expect(history?.fields.map((x) => x.key).slice(0, 5)).toEqual([
      'startMonth',
      'catchUpOrCleanup',
      'needsCatchUp',
      'catchUpFrom',
      'needsCleanup',
    ]);
    const label = (key: string) => intakeFields(form).find((x) => x.key === key)?.label;
    expect(label('startMonth')).toBe(
      'What month and year would you like us to begin bookkeeping for you?',
    );
    expect(label('needsCatchUp')).toBe('Do you need prior months or years caught up?');
    expect(label('catchUpFrom')).toBe('If yes, from what date should we start?');
  });

  it('takes Yes, No or Not sure, whatever the catch-up answer is', () => {
    expect(check({}).paths).toContain('needsCleanup');
    for (const needsCleanup of ['YES', 'NO', 'NOT_SURE']) {
      for (const needsCatchUp of [true, false]) {
        expect(check({ needsCatchUp, needsCleanup }).paths).not.toContain('needsCleanup');
      }
    }
    expect(check({ needsCleanup: 'MAYBE' }).paths).toContain('needsCleanup');
  });
});

describe('BK-03.2 cleanup months', () => {
  const months = (answers: Record<string, unknown>) =>
    check(answers).paths.filter((p) => /^(cleanupMonths|lastReconciledMonth)/.test(p));
  const row = (id: string, from: string, through: string) => ({ id, from, through });

  it('needs the months only for Yes; the last reconciled month is never required', () => {
    expect(months({ needsCleanup: 'YES' })).toEqual(['cleanupMonths']);
    expect(months({ needsCleanup: 'NO' })).toEqual([]);
    expect(months({ needsCleanup: 'NOT_SURE' })).toEqual([]);
  });

  it('takes several periods, each with both months', () => {
    const periods = [row('p1', '2026-01', '2026-03'), row('p2', '2026-06', '2026-06')];
    const both = check({
      needsCleanup: 'YES',
      cleanupMonths: periods,
      lastReconciledMonth: '2025-12',
    });
    expect(both.paths.filter((p) => p.startsWith('cleanupMonths'))).toEqual([]);
    expect(both.answers['cleanupMonths']).toEqual(periods);
    expect(both.answers['lastReconciledMonth']).toBe('2025-12');
    expect(months({ needsCleanup: 'YES', cleanupMonths: [{ id: 'p1', from: '2026-01' }] })).toEqual(
      ['cleanupMonths.0.through'],
    );
  });

  it('keeps the last reconciled month for Not sure, and drops hidden answers for No', () => {
    const filled = {
      cleanupMonths: [row('p1', '2026-01', '2026-03')],
      lastReconciledMonth: '2025-12',
    };
    const unsure = check({ ...filled, needsCleanup: 'NOT_SURE' }).answers;
    expect(unsure['lastReconciledMonth']).toBe('2025-12');
    expect(unsure).not.toHaveProperty('cleanupMonths');
    const no = check({ ...filled, needsCleanup: 'NO' }).answers;
    expect(no).not.toHaveProperty('cleanupMonths');
    expect(no).not.toHaveProperty('lastReconciledMonth');
  });
});

describe('BK-03.3 accountant access', () => {
  const systems = form.steps.flatMap((s) => s.sections).find((s) => s.key === 'systems');

  it('asks for an invitation, never for a login', () => {
    const group = systems?.fields.find((x) => x.type === 'group');
    const labels = group?.type === 'group' ? group.fields.map((x) => x.label) : [];
    expect(labels).toEqual(['System / Platform', 'Who can send the invitation?', 'Notes (if any)']);
    expect(labels.join(' ')).not.toMatch(/user ?name|password|log ?in/i);
    expect(systems?.subtitle).not.toMatch(/provide login/i);
    const note = systems?.fields.find((x) => x.key === 'noPasswords');
    expect(JSON.stringify(note)).toMatch(/invite \{firmName\} as an authorized accountant/);
  });

  it('keeps the rows of a form already started, and stays optional', () => {
    const rows = [
      { id: 's1', system: 'QuickBooks Online', username: 'Avery Example', notes: null },
    ];
    const kept = check({ systems: rows });
    expect(kept.paths.filter((p) => p.startsWith('systems'))).toEqual([]);
    expect(kept.answers['systems']).toMatchObject([
      { system: 'QuickBooks Online', username: 'Avery Example' },
    ]);
    expect(check({}).paths).not.toContain('systems');
  });
});
