// Tax Planning Review 3 R03: the plan editor's named steps, how far each one is, the fields the
// next action points at, the saved state and where to resume. Plain functions of the plan, so the
// stepper, the workflow panel and the tests read the same rule.

export const STEPS = [
  'Client & Plan Details',
  'Financial Overview',
  'Goals & Strategies',
  'Implementation Plan',
  'Review & Save',
] as const;
export const PATHS = ['', '/financials', '/goals', '/implementation', '/review'] as const;

export type StepNo = 1 | 2 | 3 | 4 | 5;

/** A field (or the part of a step) that still needs something: `field` is its id on the page. */
export interface StepField {
  step: StepNo;
  field: string;
  label: string;
}

export type StepState = 'COMPLETE' | 'INCOMPLETE' | 'NOT_STARTED' | 'RESTRICTED';

export interface StepProgress {
  step: StepNo;
  name: string;
  state: StepState;
  missing: StepField[];
}

/** What the steps read of a plan (a TaxPlanDetail fits). */
export interface PlanFacts {
  status: string;
  canEdit: boolean;
  name: string;
  planYear: number;
  filingStatus: string | null;
  entityType: string | null;
  goals: readonly string[];
  /** Review 3 R13: the client's own goals (the old "Other" goal is the first of them). */
  customGoals: readonly string[];
  assignedTo: { name: string } | null;
  targetCompletionOn: string | null;
  /** Null: the figures are restricted for the caller's role. */
  inputs: readonly unknown[] | null;
  staleData: boolean;
  strategies: readonly { selected: boolean; status: string }[];
  discussions: readonly unknown[];
  workflow: {
    conflict: string | null;
    readiness: readonly { key: string; done: boolean }[];
  };
}

/** The ids of the fields the links jump to. They all start with `plan-`. */
export const FIELD = {
  client: 'plan-client',
  year: 'plan-year',
  filing: 'plan-filing',
  entity: 'plan-entity',
  name: 'plan-name',
  goals: 'plan-goals',
  otherGoal: 'plan-other-goal',
  assigned: 'plan-assigned',
  target: 'plan-target',
  figures: 'plan-figures',
  strategies: 'plan-add-strategy',
  discussion: 'plan-schedule-discussion',
  finalize: 'plan-workflow',
} as const;

const field = (step: StepNo, id: string, label: string): StepField => ({ step, field: id, label });

/** Each step with what it still needs. Without a plan (not saved yet) nothing has started. */
export function planSteps(plan: PlanFacts | undefined): StepProgress[] {
  if (!plan)
    return STEPS.map((name, i) => ({
      step: (i + 1) as StepNo,
      name,
      state: 'NOT_STARTED',
      missing: [],
    }));
  const one: StepField[] = [
    ...(plan.name.trim() ? [] : [field(1, FIELD.name, 'Plan Name')]),
    ...(plan.filingStatus ? [] : [field(1, FIELD.filing, 'Filing Status')]),
    ...(plan.entityType?.trim() ? [] : [field(1, FIELD.entity, 'Entity Type')]),
    ...(plan.goals.some((g) => g !== 'OTHER') || plan.customGoals.length
      ? []
      : plan.goals.includes('OTHER')
        ? // "Other" ticked on an older plan with nothing written: it needs its custom goal.
          [field(1, FIELD.otherGoal, 'Custom goal')]
        : [field(1, FIELD.goals, 'Planning Goals')]),
    ...(plan.assignedTo ? [] : [field(1, FIELD.assigned, 'Assigned To')]),
    ...(plan.targetCompletionOn ? [] : [field(1, FIELD.target, 'Target Completion Date')]),
  ];
  const two: StepField[] =
    plan.inputs === null
      ? []
      : plan.inputs.length === 0
        ? [field(2, FIELD.figures, 'At least one figure')]
        : plan.staleData
          ? [field(2, FIELD.figures, 'Figures less than a year old')]
          : [];
  const three: StepField[] = plan.strategies.some((s) => s.selected && s.status !== 'DECLINED')
    ? []
    : [field(3, FIELD.strategies, 'A selected strategy that is not declined')];
  const four: StepField[] = plan.discussions.length
    ? []
    : [field(4, FIELD.discussion, 'A client discussion')];
  const finalized = plan.workflow.readiness.find((r) => r.key === 'finalized')?.done ?? false;
  const five: StepField[] = finalized
    ? []
    : [field(5, FIELD.finalize, 'Finalize the plan after its last change')];
  return [one, two, three, four, five].map((missing, i) => ({
    step: (i + 1) as StepNo,
    name: STEPS[i]!,
    state:
      i === 1 && plan.inputs === null ? 'RESTRICTED' : missing.length ? 'INCOMPLETE' : 'COMPLETE',
    missing,
  }));
}

/** How many steps are complete, of those the caller can work on (a restricted step is left out). */
export function progressOf(steps: StepProgress[]): { done: number; total: number; pct: number } {
  const counted = steps.filter((s) => s.state !== 'RESTRICTED');
  const done = counted.filter((s) => s.state === 'COMPLETE').length;
  return {
    done,
    total: counted.length,
    pct: counted.length ? Math.round((done / counted.length) * 100) : 0,
  };
}

/** The statuses in which the plan is still being built, so its steps are the work to do. */
const BUILDING = ['DRAFT', 'SCHEDULED', 'IN_PROGRESS'];

/**
 * The fields the plan's next action points at: those of the first unfinished step, in order,
 * while the plan is being built and may be changed. Empty when a status conflict comes first
 * (its own fix is the next action), when the plan is frozen, or when every step is complete.
 */
export function nextFieldsOf(
  plan: PlanFacts,
  steps: StepProgress[] = planSteps(plan),
): { step: StepProgress; fields: StepField[] } | null {
  if (!plan.canEdit || plan.workflow.conflict || !BUILDING.includes(plan.status)) return null;
  const first = steps.find((s) => s.state === 'INCOMPLETE');
  return first ? { step: first, fields: first.missing } : null;
}

export type SaveKind = 'SAVING' | 'FAILED' | 'UNSAVED' | 'NEW' | 'SAVED';

/** What a step reports of its own saving. */
export interface StepSave {
  dirty: boolean;
  saving: boolean;
  /** Why the last save did not go through (null: it did, or none was tried). */
  failure: string | null;
  retry?: () => void;
}
export const IDLE: StepSave = { dirty: false, saving: false, failure: null };

/**
 * The plan's saved state. A save that failed is its own state: it never reads as an unfinished
 * item, and it stays until a save goes through.
 */
export function saveKindOf(s: { saved: boolean } & Omit<StepSave, 'retry'>): SaveKind {
  if (s.saving) return 'SAVING';
  if (s.failure) return 'FAILED';
  if (s.dirty) return 'UNSAVED';
  return s.saved ? 'SAVED' : 'NEW';
}

/** Where the user last worked on a plan (kept in this browser; no client data). */
export interface ResumePosition {
  step: StepNo;
  field: string | null;
  at: string;
}

export const resumeKey = (planId: string) => `firmivra:tax-plan-resume:${planId}`;

const isStep = (n: unknown): n is StepNo => typeof n === 'number' && [1, 2, 3, 4, 5].includes(n);

/** Reads a stored position; anything that is not one (old, edited by hand) is ignored. */
export function parseResume(raw: string | null | undefined): ResumePosition | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ResumePosition> | null;
    if (!v || !isStep(v.step)) return null;
    const at = typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at)) ? v.at : null;
    if (!at) return null;
    const f = typeof v.field === 'string' && /^plan-[a-z-]{1,40}$/.test(v.field) ? v.field : null;
    return { step: v.step, field: f, at };
  } catch {
    return null;
  }
}

export interface ResumeOffer {
  step: StepNo;
  name: string;
  field: string | null;
  /** When the user was last there; null when the offer is the first unfinished step. */
  at: string | null;
}

/**
 * Where to pick the plan up, when that is not the step on screen: the place the user last worked
 * (this browser), else the first unfinished step of a plan that may still be changed.
 */
export function resumeOf(
  saved: ResumePosition | null,
  steps: StepProgress[],
  current: StepNo,
  canEdit: boolean,
): ResumeOffer | null {
  if (saved)
    return saved.step === current
      ? null
      : { step: saved.step, name: STEPS[saved.step - 1]!, field: saved.field, at: saved.at };
  if (!canEdit) return null;
  const first = steps.find((s) => s.state === 'INCOMPLETE');
  if (!first || first.step === current) return null;
  return {
    step: first.step,
    name: first.name,
    field: first.missing[0]?.field ?? null,
    at: null,
  };
}

/** The editor's address of a step, with the field to jump to. */
export const stepHref = (planId: string, step: StepNo, fieldId?: string | null) =>
  `/tax-planning/plans/${planId}/edit${PATHS[step - 1]}${fieldId ? `#${fieldId}` : ''}`;
