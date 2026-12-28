import { describe, expect, it } from 'vitest';
import {
  FIELD,
  type PlanFacts,
  nextFieldsOf,
  parseResume,
  planSteps,
  progressOf,
  resumeOf,
  saveKindOf,
  stepHref,
} from './plan-progress';

// Tax Planning Review 3 R03: the steps' progress, the next action's fields, the saved state and
// the resume position.

const done: PlanFacts = {
  status: 'IN_PROGRESS',
  canEdit: true,
  name: '2026 Tax Strategy Plan',
  planYear: 2026,
  filingStatus: 'SINGLE',
  entityType: 'S Corporation',
  goals: ['REDUCE_TAX'],
  customGoals: [],
  assignedTo: { name: 'Alex Rivera' },
  targetCompletionOn: '2026-12-31',
  inputs: [{}],
  staleData: false,
  strategies: [{ selected: true, status: 'PROPOSED' }],
  discussions: [{}],
  workflow: { conflict: null, readiness: [{ key: 'finalized', done: true }] },
};
const plan = (over: Partial<PlanFacts> = {}): PlanFacts => ({ ...done, ...over });
const states = (p: PlanFacts | undefined) => planSteps(p).map((s) => s.state);
const fields = (p: PlanFacts, step: number) => planSteps(p)[step - 1]!.missing.map((m) => m.field);

describe('planSteps', () => {
  it('names the five steps, none started before the plan is saved', () => {
    const steps = planSteps(undefined);
    expect(steps.map((s) => s.name)).toEqual([
      'Client & Plan Details',
      'Financial Overview',
      'Goals & Strategies',
      'Implementation Plan',
      'Review & Save',
    ]);
    expect(states(undefined)).toEqual(Array(5).fill('NOT_STARTED'));
    expect(progressOf(steps)).toEqual({ done: 0, total: 5, pct: 0 });
  });

  it('marks every step complete when nothing is missing', () => {
    expect(states(done)).toEqual(Array(5).fill('COMPLETE'));
    expect(progressOf(planSteps(done))).toEqual({ done: 5, total: 5, pct: 100 });
  });

  it('lists each unfinished field of Client & Plan Details, in the order of the form', () => {
    const p = plan({
      filingStatus: null,
      entityType: '  ',
      goals: [],
      assignedTo: null,
      targetCompletionOn: null,
    });
    expect(fields(p, 1)).toEqual([
      FIELD.filing,
      FIELD.entity,
      FIELD.goals,
      FIELD.assigned,
      FIELD.target,
    ]);
    expect(planSteps(p)[0]!.state).toBe('INCOMPLETE');
  });

  it('asks for a custom goal only when Other is all an older plan has, with nothing written', () => {
    expect(fields(plan({ goals: ['OTHER'], customGoals: [] }), 1)).toEqual([FIELD.otherGoal]);
    expect(fields(plan({ goals: ['OTHER'], customGoals: ['Sell the firm'] }), 1)).toEqual([]);
    // R13: custom goals alone are goals enough, and a listed goal needs no custom one.
    expect(fields(plan({ goals: [], customGoals: ['Sell the firm'] }), 1)).toEqual([]);
    expect(fields(plan({ goals: ['REDUCE_TAX', 'OTHER'], customGoals: [] }), 1)).toEqual([]);
    expect(fields(plan({ goals: [], customGoals: [] }), 1)).toEqual([FIELD.goals]);
  });

  it('Financial Overview: no figure, old figures, and figures restricted for the role', () => {
    expect(planSteps(plan({ inputs: [] }))[1]!.missing[0]!.label).toBe('At least one figure');
    expect(planSteps(plan({ staleData: true }))[1]!.missing[0]!.label).toBe(
      'Figures less than a year old',
    );
    const restricted = planSteps(plan({ inputs: null }));
    expect(restricted[1]!.state).toBe('RESTRICTED');
    // A step the caller cannot work on is left out of the count.
    expect(progressOf(restricted)).toEqual({ done: 4, total: 4, pct: 100 });
  });

  it('Goals & Strategies needs a selected strategy that is not declined', () => {
    expect(states(plan({ strategies: [] }))[2]).toBe('INCOMPLETE');
    expect(states(plan({ strategies: [{ selected: false, status: 'PROPOSED' }] }))[2]).toBe(
      'INCOMPLETE',
    );
    expect(states(plan({ strategies: [{ selected: true, status: 'DECLINED' }] }))[2]).toBe(
      'INCOMPLETE',
    );
  });

  it('Implementation needs a client discussion; Review & Save a current finalized version', () => {
    expect(fields(plan({ discussions: [] }), 4)).toEqual([FIELD.discussion]);
    const open = plan({
      workflow: { conflict: null, readiness: [{ key: 'finalized', done: false }] },
    });
    expect(fields(open, 5)).toEqual([FIELD.finalize]);
    expect(progressOf(planSteps(open))).toEqual({ done: 4, total: 5, pct: 80 });
  });
});

describe('nextFieldsOf', () => {
  it('points at the fields of the first unfinished step only', () => {
    const p = plan({ filingStatus: null, inputs: [], strategies: [] });
    const next = nextFieldsOf(p)!;
    expect(next.step.step).toBe(1);
    expect(next.fields).toEqual([{ step: 1, field: FIELD.filing, label: 'Filing Status' }]);
    expect(nextFieldsOf(plan({ inputs: [], strategies: [] }))!.step.name).toBe(
      'Financial Overview',
    );
  });

  it('skips a restricted step', () => {
    expect(nextFieldsOf(plan({ inputs: null, strategies: [] }))!.step.step).toBe(3);
  });

  it('is empty when every step is complete', () => {
    expect(nextFieldsOf(done)).toBeNull();
  });

  it('is empty when the plan cannot be changed, is past building, or its status conflicts', () => {
    const open = { filingStatus: null };
    expect(nextFieldsOf(plan({ ...open, canEdit: false }))).toBeNull();
    expect(nextFieldsOf(plan({ ...open, status: 'UNDER_REVIEW' }))).toBeNull();
    expect(nextFieldsOf(plan({ ...open, status: 'CLOSED' }))).toBeNull();
    expect(
      nextFieldsOf(plan({ ...open, workflow: { conflict: 'Version 1 was sent.', readiness: [] } })),
    ).toBeNull();
    expect(nextFieldsOf(plan({ ...open, status: 'DRAFT' }))).not.toBeNull();
  });
});

describe('saveKindOf', () => {
  const s = { saved: true, dirty: false, saving: false, failure: null };
  it('tells saved, new, unsaved, saving and failed apart', () => {
    expect(saveKindOf(s)).toBe('SAVED');
    expect(saveKindOf({ ...s, saved: false })).toBe('NEW');
    expect(saveKindOf({ ...s, dirty: true })).toBe('UNSAVED');
    expect(saveKindOf({ ...s, dirty: true, saving: true })).toBe('SAVING');
  });

  it('keeps a failed save apart from unsaved changes until a save goes through', () => {
    expect(saveKindOf({ ...s, dirty: true, failure: 'Try again.' })).toBe('FAILED');
    expect(saveKindOf({ ...s, dirty: true, failure: 'Try again.', saving: true })).toBe('SAVING');
  });
});

describe('resume position', () => {
  const at = '2026-12-23T09:30:00.000Z';
  it('reads a stored position and ignores anything else', () => {
    expect(parseResume(JSON.stringify({ step: 3, field: 'plan-add-strategy', at }))).toEqual({
      step: 3,
      field: 'plan-add-strategy',
      at,
    });
    expect(parseResume(JSON.stringify({ step: 2, field: null, at }))!.field).toBeNull();
    // A field id that is not one of the editor's is dropped, the step is kept.
    expect(parseResume(JSON.stringify({ step: 2, field: '"><script>', at }))).toEqual({
      step: 2,
      field: null,
      at,
    });
    for (const raw of [null, '', 'x', '{}', '{"step":9,"at":"x"}', `{"step":2,"at":"never"}`])
      expect(parseResume(raw)).toBeNull();
  });

  it('offers the place last worked on, unless that is the step on screen', () => {
    const steps = planSteps(done);
    const saved = { step: 3 as const, field: 'plan-add-strategy', at };
    expect(resumeOf(saved, steps, 1, true)).toEqual({
      step: 3,
      name: 'Goals & Strategies',
      field: 'plan-add-strategy',
      at,
    });
    expect(resumeOf(saved, steps, 3, true)).toBeNull();
    // A plan that is now read-only still opens where it was left.
    expect(resumeOf(saved, steps, 1, false)!.step).toBe(3);
  });

  it('without one, offers the first unfinished step of a plan that may be changed', () => {
    const steps = planSteps(plan({ inputs: [] }));
    expect(resumeOf(null, steps, 1, true)).toEqual({
      step: 2,
      name: 'Financial Overview',
      field: FIELD.figures,
      at: null,
    });
    expect(resumeOf(null, steps, 2, true)).toBeNull();
    expect(resumeOf(null, steps, 1, false)).toBeNull();
    expect(resumeOf(null, planSteps(done), 1, true)).toBeNull();
  });
});

describe('stepHref', () => {
  it('addresses a step, and a field of it', () => {
    expect(stepHref('p1', 1)).toBe('/tax-planning/plans/p1/edit');
    expect(stepHref('p1', 2, FIELD.figures)).toBe(
      '/tax-planning/plans/p1/edit/financials#plan-figures',
    );
    expect(stepHref('p1', 5, null)).toBe('/tax-planning/plans/p1/edit/review');
  });
});
