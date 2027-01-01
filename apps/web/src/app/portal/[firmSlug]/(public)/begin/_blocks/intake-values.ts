import {
  ApiRequestError,
  asksTaxYear,
  checkIntakeAnswers,
  type IntakeAnswers,
  type IntakeAnswerValue,
  type IntakeField,
  type IntakeFormDefinition,
  type IntakeIssue,
  type IntakeScalarField,
  type IntakeStep,
  type IntakeUpload,
  intakeFields,
  intakeFileSizeProblem,
  intakeRowConditionHolds,
  intakeRowsFrom,
  INTAKE_MAX_FILE_SIZE_MB,
  intakeStepFields,
  intakeUploadCounts,
  type MaskedNumber,
  type ScanStatus,
  shownIntakeKeys,
  shownIntakeOptions,
  UNCHOSEN_TAX_YEAR,
} from '@firmivra/types';

// What the screen holds for each answer while the person types, and the conversion to and from
// the answers the API takes (packages/types/src/intake/answers.ts). Inputs hold text ("1,234.50"
// for a currency); numbers become cents only when a step is saved or checked.

export type ScreenScalar = string | string[] | boolean | null | MaskedNumber;
export type ScreenRow = { id: string } & Record<string, ScreenScalar>;
export type ScreenGrid = Record<string, Record<string, string>>;
export interface ScreenUpload {
  notAvailable: boolean;
  reason: string;
}
export type ScreenValue = ScreenScalar | ScreenRow[] | ScreenGrid | ScreenUpload;
export type ScreenValues = Record<string, ScreenValue>;

export const isMasked = (v: unknown): v is MaskedNumber =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && 'last4' in v;

/** Text typed into a currency input as cents; null when it is not an amount. */
export function toCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
const fromCents = (cents: number) => (cents / 100).toFixed(2);

export const formatCents = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

function scalarToScreen(f: IntakeScalarField, v: IntakeAnswerValue | undefined): ScreenScalar {
  if (v === undefined || v === null) return f.type === 'yesNo' ? null : emptyScalar(f);
  if (f.type === 'currency' && typeof v === 'number') return fromCents(v);
  if ((f.type === 'number' || f.type === 'year') && typeof v === 'number') return String(v);
  if (isMasked(v)) return { last4: v.last4 };
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
  return emptyScalar(f);
}

function emptyScalar(f: IntakeScalarField): ScreenScalar {
  if (f.type === 'checkboxes' || (f.type === 'state' && f.multiple)) return [];
  if (f.type === 'checkbox') return false;
  if (f.type === 'yesNo') return null;
  if (f.type === 'radio' && f.defaultValue) return f.defaultValue;
  return '';
}

export const newRowId = () => crypto.randomUUID();

export function emptyRow(fields: readonly IntakeScalarField[]): ScreenRow {
  const row: ScreenRow = { id: newRowId() };
  for (const sub of fields) row[sub.key] = emptyScalar(sub);
  return row;
}

/** One field's screen value from its stored answer (or empty). */
export function toScreen(f: IntakeField, v: IntakeAnswerValue | undefined): ScreenValue {
  switch (f.type) {
    case 'info':
      return null;
    case 'upload': {
      const u = v as { notAvailable?: boolean; reason?: string | null } | undefined;
      return { notAvailable: u?.notAvailable ?? false, reason: u?.reason ?? '' };
    }
    case 'grid': {
      const stored = (v ?? {}) as Record<string, Record<string, unknown> | null>;
      const out: ScreenGrid = {};
      for (const row of f.rows) {
        out[row.key] = {};
        for (const col of f.columns) {
          const cell = stored[row.key]?.[col.key];
          out[row.key]![col.key] =
            typeof cell === 'number' ? fromCents(cell) : typeof cell === 'string' ? cell : '';
        }
      }
      return out;
    }
    case 'group': {
      const rows = Array.isArray(v) ? (v as Record<string, IntakeAnswerValue>[]) : [];
      const screen = rows.map((stored) => {
        const row: ScreenRow = { id: typeof stored['id'] === 'string' ? stored['id'] : newRowId() };
        for (const sub of f.fields) row[sub.key] = scalarToScreen(sub, stored[sub.key]);
        return row;
      });
      while (screen.length < f.minItems) screen.push(emptyRow(f.fields));
      return screen;
    }
    default:
      return scalarToScreen(f, v);
  }
}

/** Screen values for every field of the form, from the answers saved so far. */
export function screenValues(definition: IntakeFormDefinition, answers: IntakeAnswers) {
  const out: ScreenValues = {};
  for (const step of definition.steps) {
    for (const f of intakeStepFields(step)) out[f.key] = toScreen(f, answers[f.key]);
  }
  return out;
}

function scalarToAnswer(f: IntakeScalarField, v: ScreenValue | undefined): unknown {
  if (v === undefined || v === null) return null;
  if (isMasked(v)) return v;
  if (typeof v === 'string') {
    const text = v.trim();
    if (text === '') return null;
    if (f.type === 'currency') return toCents(text) ?? text;
    if (f.type === 'number' || f.type === 'year') return /^-?\d+$/.test(text) ? Number(text) : text;
    if (f.type === 'ssn' || f.type === 'ein') return text.replace(/\D/g, '');
    return v;
  }
  if (Array.isArray(v)) return v.length ? v : null;
  if (typeof v === 'boolean') return f.type === 'checkbox' && !v ? null : v;
  return null;
}

/**
 * Intake guide A QT-02.4: a choice's answer without the options the form's earlier answers hide
 * ("Yes, to a state" once no state agency is chosen on Step 1). Other fields are kept as they are.
 */
export function withoutHiddenOptions(
  f: IntakeField,
  v: ScreenValue | undefined,
  earlier: Readonly<Record<string, unknown>>,
): ScreenValue | undefined {
  if (f.type !== 'radio' && f.type !== 'select' && f.type !== 'checkboxes') return v;
  if (!f.options.some((o) => o.showIf)) return v;
  const offered = new Set(shownIntakeOptions(f.options, earlier).map((o) => o.value));
  if (Array.isArray(v))
    return (v as unknown[]).filter((c): c is string => offered.has(c as string));
  return typeof v === 'string' && v !== '' && !offered.has(v) ? '' : v;
}

/**
 * QT-02.4: a `rowsFrom` group's screen rows for the form's earlier answers, one per state chosen
 * there, in that order (a new state gets an empty row with its state filled in).
 */
export function rowsForStates(
  f: Extract<IntakeField, { type: 'group' }>,
  rows: readonly ScreenRow[],
  earlier: Readonly<Record<string, unknown>>,
): ScreenRow[] {
  const key = f.rowsFrom?.key;
  if (!key) return [...rows];
  return intakeRowsFrom(f, rows, earlier, (state) => ({ ...emptyRow(f.fields), [key]: state }));
}

/**
 * The screen values a group row's condition reads from the rest of the form: the shown fields'
 * when `shown` is known (a condition reading a hidden field does not hold), otherwise all of them.
 */
export function earlierValues(
  values: ScreenValues,
  shown?: ReadonlySet<string>,
): Record<string, unknown> {
  return shown
    ? Object.fromEntries(Object.entries(values).filter(([key]) => shown.has(key)))
    : values;
}

/**
 * One field's answer as the API takes it (`null` is "no answer"). `earlier` is what a group row's
 * condition reads from the rest of the form (`earlierValues`).
 */
export function toAnswer(
  f: IntakeField,
  v: ScreenValue | undefined,
  earlier: Readonly<Record<string, unknown>> = {},
): unknown {
  switch (f.type) {
    case 'info':
      return undefined;
    case 'upload': {
      const u = v as ScreenUpload | undefined;
      if (!u?.notAvailable) return null;
      return { notAvailable: true, reason: u.reason.trim() || null };
    }
    case 'grid': {
      const grid = (v ?? {}) as ScreenGrid;
      const out: Record<string, Record<string, unknown>> = {};
      for (const row of f.rows) {
        const cells: Record<string, unknown> = {};
        for (const col of f.columns) {
          const text = (grid[row.key]?.[col.key] ?? '').trim();
          if (text === '') continue;
          cells[col.key] = col.type === 'currency' ? (toCents(text) ?? text) : text;
        }
        if (Object.keys(cells).length) out[row.key] = cells;
      }
      return Object.keys(out).length ? out : null;
    }
    case 'group': {
      const typed = Array.isArray(v) ? (v as ScreenRow[]) : [];
      // QT-02.4: rows follow the states chosen earlier; a dropped state's row is not sent.
      const rows = f.rowsFrom ? rowsForStates(f, typed, earlier) : typed;
      const out = rows.map((row) => {
        const answer: Record<string, unknown> = { id: row.id };
        for (const sub of f.fields) {
          // A row's field its own (or the form's earlier) answers hide is not sent (a leftover
          // would fail the save).
          if (!intakeRowConditionHolds(f, sub, row, earlier)) continue;
          const value = scalarToAnswer(sub, row[sub.key]);
          if (value !== null) answer[sub.key] = value;
        }
        return answer;
      });
      return out.length ? out : null;
    }
    default:
      return scalarToAnswer(f, withoutHiddenOptions(f, v, earlier));
  }
}

/**
 * A step's answers for a save: every field of the step (null clears it). With `shown`, a field
 * the answers hide is sent as null, so a leftover (a spouse's part SSN) never blocks the save.
 */
export function stepAnswers(
  step: IntakeStep,
  values: ScreenValues,
  shown?: ReadonlySet<string>,
): IntakeAnswers {
  const out: Record<string, unknown> = {};
  const earlier = earlierValues(values, shown);
  for (const f of intakeStepFields(step)) {
    if (shown && !shown.has(f.key)) {
      if (f.type !== 'info') out[f.key] = null;
      continue;
    }
    const v = toAnswer(f, values[f.key], earlier);
    if (v !== undefined) out[f.key] = v;
  }
  return out as IntakeAnswers;
}

/**
 * The step's screen values after a save: a field the answers hide was saved as null (and a row's
 * hidden field left out), so it is emptied here too. A masked SSN kept on screen would otherwise
 * come back as `{ last4 }` with no stored number behind it, and the next save would refuse it.
 */
export function clearHidden(
  definition: IntakeFormDefinition,
  step: IntakeStep,
  values: ScreenValues,
): ScreenValues {
  const shown = shownIntakeKeys(definition, allAnswers(definition, values)).fields;
  const earlier = earlierValues(values, shown);
  const out: ScreenValues = { ...values };
  for (const f of intakeStepFields(step)) {
    if (!shown.has(f.key)) {
      out[f.key] = toScreen(f, undefined);
    } else if (f.type === 'group' && Array.isArray(values[f.key])) {
      const rows = values[f.key] as ScreenRow[];
      out[f.key] = (f.rowsFrom ? rowsForStates(f, rows, earlier) : rows).map((row) => {
        const next: ScreenRow = { ...row };
        for (const sub of f.fields) {
          if (!intakeRowConditionHolds(f, sub, row, earlier)) next[sub.key] = emptyScalar(sub);
        }
        return next;
      });
    } else {
      const kept = withoutHiddenOptions(f, values[f.key], earlier);
      if (kept !== undefined) out[f.key] = kept;
    }
  }
  return out;
}

/**
 * The screen values with each group row's fields that the form's answers hide emptied: what the
 * review lists (submit drops them too). A row field can hang on an earlier step's answer (QT-02.2),
 * so a change there leaves values the row's own step has not cleared yet.
 */
export function shownRowValues(
  definition: IntakeFormDefinition,
  values: ScreenValues,
  shown: ReadonlySet<string>,
): ScreenValues {
  const earlier = earlierValues(values, shown);
  const out: ScreenValues = { ...values };
  for (const f of intakeFields(definition)) {
    if (f.type !== 'group') {
      // QT-02.4: an option the earlier answers hide is not listed (submit refuses it).
      const kept = withoutHiddenOptions(f, values[f.key], earlier);
      if (kept !== undefined) out[f.key] = kept;
      continue;
    }
    if (!Array.isArray(values[f.key])) continue;
    const rows = values[f.key] as ScreenRow[];
    out[f.key] = (f.rowsFrom ? rowsForStates(f, rows, earlier) : rows).map((row) => {
      const next: ScreenRow = { ...row };
      for (const sub of f.fields) {
        if (!intakeRowConditionHolds(f, sub, row, earlier)) next[sub.key] = emptyScalar(sub);
      }
      return next;
    });
  }
  return out;
}

/** The key of the review step the screen adds to a form that has none (never sent to the API). */
export const ADDED_REVIEW_KEY = 'reviewAndSubmitScreen';

/**
 * Client Portal Review 3 R03: a form made in the form builder has no review step (each of its
 * steps is `review: false`), so Continue on its last step saved and then had nowhere to go: no
 * review, no agreement, no Submit Intake Form. Such a form gets a "Review and Submit" step of the
 * screen's own at the end. It has no fields, is never saved as a step, and the submit sends no
 * answers for it (the last real step was saved by its Continue).
 */
export function withReviewStep(definition: IntakeFormDefinition): IntakeFormDefinition {
  const last = definition?.steps?.at(-1);
  if (!last || last.review) return definition;
  const review: IntakeStep = {
    key: ADDED_REVIEW_KEY,
    title: 'Review and Submit',
    review: true,
    sections: [],
  };
  return { ...definition, steps: [...definition.steps, review] };
}

/**
 * Intake guide A SH-04.2: the last step's name in the progress steps, the step line and its heading
 * is one title. When the service's agreement is off nothing is signed, so a step named "Review &
 * Sign Agreement" reads "Review & Submit" in all of them, and its subtitle doesn't mention signing.
 */
export function withoutSigning(definition: IntakeFormDefinition): IntakeFormDefinition {
  const signs = /\bsign(ing)?\b/i;
  return {
    ...definition,
    steps: definition.steps.map((s) =>
      s.review
        ? {
            ...s,
            title: signs.test(s.title) ? 'Review & Submit' : s.title,
            ...(s.subtitle && signs.test(s.subtitle)
              ? { subtitle: 'Please review your information before you submit.' }
              : {}),
          }
        : s,
    ),
  };
}

/** The review step the screen added (no fields, nothing to save). */
export const isAddedReview = (step: Pick<IntakeStep, 'key'> | undefined) =>
  step?.key === ADDED_REVIEW_KEY;

/** Every answer of the form, for the condition checks and the submit check. */
export function allAnswers(definition: IntakeFormDefinition, values: ScreenValues) {
  const out: Record<string, unknown> = {};
  for (const step of definition.steps) Object.assign(out, stepAnswers(step, values));
  return out as IntakeAnswers;
}

const SCAN_OF: Record<IntakeUpload['status'], ScanStatus> = {
  CHECKING: 'PENDING',
  READY: 'CLEAN',
  BLOCKED: 'INFECTED',
};

/** The problems the submit would find on this step (required fields, formats). */
export function stepIssues(
  definition: IntakeFormDefinition,
  step: IntakeStep,
  values: ScreenValues,
  uploads: readonly IntakeUpload[],
): IntakeIssue[] {
  const counts = intakeUploadCounts(
    uploads.map((u) => ({ slot: u.slot, status: SCAN_OF[u.status] })),
  );
  const { issues } = checkIntakeAnswers(definition, allAnswers(definition, values), {
    mode: 'submit',
    uploads: counts,
    today: localToday(),
  });
  return issues.filter((issue) => issue.step === step.key);
}

/**
 * Where a form left earlier opens again: the first step not saved yet, or saved with something
 * still missing (Back and Save and Continue Later save a step as it is). The last one when every
 * step is done.
 */
export function resumeStep(
  definition: IntakeFormDefinition,
  steps: readonly IntakeStep[],
  savedSteps: readonly string[],
  values: ScreenValues,
  uploads: readonly IntakeUpload[],
): string {
  const open = steps.find(
    (s) => !savedSteps.includes(s.key) || stepIssues(definition, s, values, uploads).length > 0,
  );
  return (open ?? steps.at(-1))?.key ?? '';
}

/** The problems a save of this step would find (formats and limits; nothing is required). */
export function saveIssues(
  definition: IntakeFormDefinition,
  step: IntakeStep,
  values: ScreenValues,
  shown: ReadonlySet<string>,
): IntakeIssue[] {
  return checkIntakeAnswers(definition, stepAnswers(step, values, shown), {
    mode: 'save',
    step: step.key,
    today: localToday(),
  }).issues;
}

/** Today's date where the person is (toISOString would give tomorrow late in the US evening). */
export function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The message for a field (or a cell or row inside it), keyed by its path. */
export const issueKey = (path: readonly (string | number)[]) => path.join('.');

/**
 * The firm's largest file per upload in words ("10 MB"): the draft's `maxFileSizeMb` (Intake Form
 * Settings > Max file size per file), held to the platform's 100 MB as the API holds it.
 */
export const firmFileSize = (maxFileSizeMb: number) =>
  `${String(Math.min(maxFileSizeMb, INTAKE_MAX_FILE_SIZE_MB))} MB`;

/**
 * Refuses a file over the firm's limit before anything is sent, as the upload ticket would: 400
 * VALIDATION_FAILED with the `sizeBytes` detail "Files can be at most 10 MB", the words the upload
 * field shows. The platform's limit stays the outer bound (`uploadFile`'s maxBytes).
 */
export function checkFirmFileSize(file: { size: number }, maxFileSizeMb: number): void {
  const problem = intakeFileSizeProblem(file.size, maxFileSizeMb);
  if (problem) {
    throw new ApiRequestError(400, 'VALIDATION_FAILED', problem, undefined, undefined, [
      { path: 'sizeBytes', message: problem },
    ]);
  }
}

/**
 * Intake Review 3 AT and QT: the tax year the person chose on the form, once it is a whole year,
 * so "{taxYear}" says their year on every later step (`shownTaxYear` for before that).
 */
export function answeredTaxYear(values: ScreenValues): number | undefined {
  const raw = values['taxYear'];
  const year = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : undefined;
}

/**
 * What "{taxYear}" says on the open form. Intake guide A AT-06.3: a form that asks the tax year says
 * "the tax year" until the person gives one, never a year they did not choose; a form that does not
 * ask it says the firm's year for the service.
 */
export const shownTaxYear = (
  definition: IntakeFormDefinition,
  values: ScreenValues,
  firmYear: number,
): number | string =>
  answeredTaxYear(values) ?? (asksTaxYear(definition) ? UNCHOSEN_TAX_YEAR : firmYear);
