import { BadRequestException } from '@nestjs/common';
import {
  INTAKE_LIMITS,
  IntakeFormDefinition,
  type FormColors,
  type FormSettingsInput,
  type IntakeFormKey,
  type QuestionType,
  type SaveIntakeFormRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { TYPE_OF_ENGINE } from './workspace.common.js';

// The form builder's sections and questions, saved as the form engine's definition (what the
// portal renders). A draft keeps the builder's shape as far as the engine can hold it; publishing
// checks the whole definition with the engine's own schema (400 FORM_INCOMPLETE otherwise).
//
// - A builder section is a step with one section (more than 10 sections share the 10 steps).
//   A form with its own steps (a built-in form: it has a review step) keeps them instead: each
//   section stays in its step, a new section joins the step of the section above it, and a
//   section's condition is kept (Intake guide A, #74).
// - A question whose key and type match a field the form already has starts from that field, so
//   what the builder does not show (an SSN field shown as a short answer, a grid or repeating group
//   shown as a section break, option codes, limits) is kept.
// - Any other section break starts a new section of the step, titled with its label.
// - The form's description is the definition's subtitle; Form Settings ride along as
//   `formSettings` (the engine ignores the key).

type Section = NonNullable<z.output<typeof SaveIntakeFormRequest>['sections']>[number];
type Question = Section['questions'][number];
type Json = Record<string, unknown>;

export interface StoredDefinition {
  title: string;
  subtitle?: string;
  steps: { key: string; title: string; subtitle?: string; review: boolean; sections: Json[] }[];
  formSettings?: FormSettingsStored;
  key?: string;
  version?: number;
}

export interface FormSettingsStored {
  requireAllQuestions?: boolean;
  allowFileUploads?: boolean;
  requireSignature?: boolean;
  /** Intake Forms Review 3 (R3/Appt-R10): "No agreement for this form". */
  noAgreement?: boolean;
  showProgressBar?: boolean;
  expiresAfterDays?: number | null;
  successMessage?: string | null;
  /** SH-02.1: the form's own colours; null = the firm's. */
  colors?: FormColors | null;
}

const MAX_STEPS = 10;
const CHOICE: QuestionType[] = ['MULTIPLE_CHOICE', 'CHECKBOXES', 'DROPDOWN'];

export const signatureRefused = () =>
  new BadRequestException({
    code: 'VALIDATION_FAILED',
    message:
      'A form is signed when it is submitted: turn on Require signature in Form Settings instead',
  });

/** The fields of a stored definition by key (top level; a group's own fields stay inside it). */
function fieldsByKey(definition: unknown): Map<string, Json> {
  const out = new Map<string, Json>();
  const steps = (definition as { steps?: { sections?: { fields?: Json[] }[] }[] } | null)?.steps;
  for (const step of steps ?? []) {
    for (const section of step.sections ?? []) {
      for (const f of section.fields ?? []) {
        if (typeof f['key'] === 'string') out.set(f['key'], f);
      }
    }
  }
  return out;
}

type StoredStep = StoredDefinition['steps'][number];

/** The sections of a stored definition by key, with the index of the step each is in. */
function sectionsByKey(steps: readonly StoredStep[]): Map<string, { step: number; section: Json }> {
  const out = new Map<string, { step: number; section: Json }>();
  steps.forEach((step, i) => {
    for (const section of step.sections) {
      if (typeof section['key'] === 'string') out.set(section['key'], { step: i, section });
    }
  });
  return out;
}

/** A condition the builder can't show or edit (`has`, `oneOf`, a year range): kept on save. */
const builderCannotEdit = (showIf: unknown) =>
  typeof showIf === 'object' && showIf !== null && !('equals' in showIf);

/**
 * Which sections stay in the step they were in: the longest run, in the builder's order, whose
 * steps never go back (#74 review, Dec 17). Any other known section was moved past a step's
 * sections in the builder.
 */
function staying(homes: readonly (number | undefined)[]): Set<number> {
  const known = homes.flatMap((h, i) => (h === undefined ? [] : [i]));
  const best = known.map(() => 1);
  const prev = known.map(() => -1);
  known.forEach((i, a) => {
    for (let b = 0; b < a; b++) {
      if (homes[known[b]!]! <= homes[i]! && best[b]! + 1 > best[a]!) {
        best[a] = best[b]! + 1;
        prev[a] = b;
      }
    }
  });
  const out = new Set<number>();
  let at = best.length ? best.indexOf(Math.max(...best)) : -1;
  while (at >= 0) {
    out.add(known[at]!);
    at = prev[at]!;
  }
  return out;
}

/**
 * The steps a form with its own steps keeps (#74): every builder section in the step it was in,
 * a new one, or one moved past another step's sections, in the step of the section above it
 * (the first step for the first). A step left with no sections goes, unless it had none (a
 * review step of its own).
 */
function keptSteps(
  steps: readonly StoredStep[],
  sections: readonly Section[],
  parts: readonly Json[][],
): StoredStep[] {
  const home = sectionsByKey(steps);
  const homes = sections.map((s) => home.get(s.key)?.step);
  const stays = staying(homes);
  const into: Json[][] = steps.map(() => []);
  let last = 0;
  sections.forEach((s, i) => {
    if (stays.has(i)) last = homes[i]!;
    into[last]!.push(...parts[i]!);
  });
  return steps
    .map((step, i) => ({ ...step, sections: into[i]! }))
    .filter((step, i) => step.sections.length > 0 || steps[i]!.sections.length === 0);
}

/** The field a stored condition reads, if it has one. */
const conditionField = (showIf: unknown): string | undefined =>
  typeof showIf === 'object' && showIf !== null && typeof (showIf as Json)['field'] === 'string'
    ? ((showIf as Json)['field'] as string)
    : undefined;

/**
 * Intake guide A (#74 review, Dec 17): a condition the builder keeps but can't show (`has`,
 * `oneOf`, `yearIn`, an option's or a section's condition, a group's `rowsFrom`) goes when the
 * field it reads is no longer in the form, so deleting that question in the builder never leaves
 * a form the admin can't save. A condition the builder shows (`equals` on a question) is the
 * builder's own and stays as sent. An upload's `optionalWhen` (Intake guide B BK-02.1) goes too
 * when the answer it names is gone: the builder never shows it, so nobody could clear it there.
 */
function dropOrphanConditions(steps: StoredStep[]): StoredStep[] {
  const top = new Set<string>();
  for (const step of steps) {
    for (const section of step.sections) {
      for (const f of (section['fields'] as Json[] | undefined) ?? []) {
        if (typeof f['key'] === 'string') top.add(f['key']);
      }
    }
  }
  const orphan = (showIf: unknown, known: ReadonlySet<string>) => {
    const field = conditionField(showIf);
    return field !== undefined && !known.has(field);
  };
  // The fields before the one being cleaned: what an upload's `optionalWhen` may read.
  const earlier = new Map<string, Json>();
  const answerable = (condition: Json) => {
    const target = earlier.get(condition['field'] as string);
    if (!target) return false;
    if (typeof condition['equals'] === 'boolean') {
      return target['type'] === 'yesNo' || target['type'] === 'checkbox';
    }
    const codes = condition['equals'] ?? condition['oneOf'] ?? condition['includesAny'];
    if (codes === undefined || target['type'] === 'state') return true;
    const options = (target['options'] as Json[] | undefined) ?? [];
    return [codes].flat().every((code) => options.some((o) => o['value'] === code));
  };
  const cleanOptions = (f: Json, known: ReadonlySet<string>) => {
    if (!Array.isArray(f['options'])) return;
    f['options'] = (f['options'] as Json[]).map((o) => {
      if (!orphan(o['showIf'], known)) return o;
      const { showIf: _gone, ...rest } = o;
      return rest;
    });
  };
  const cleanField = (f: Json, known: ReadonlySet<string>) => {
    if (builderCannotEdit(f['showIf']) && orphan(f['showIf'], known)) delete f['showIf'];
    if (f['optionalWhen'] && !answerable(f['optionalWhen'] as Json)) delete f['optionalWhen'];
    cleanOptions(f, known);
    const rowsFrom = f['rowsFrom'] as Json | undefined;
    if (rowsFrom && typeof rowsFrom['field'] === 'string' && !top.has(rowsFrom['field'])) {
      delete f['rowsFrom'];
    }
    if (Array.isArray(f['fields'])) {
      // A group's own fields read the form's fields and their row's.
      const row = new Set(top);
      for (const inner of f['fields'] as Json[]) {
        if (typeof inner['key'] === 'string') row.add(inner['key']);
      }
      for (const inner of f['fields'] as Json[]) cleanField(inner, row);
    }
  };
  return steps.map((step) => {
    const { showIf: stepIf, ...stepRest } = step as StoredStep & { showIf?: unknown };
    const sections = step.sections.map((section) => {
      const out: Json = { ...section };
      if (orphan(out['showIf'], top)) delete out['showIf'];
      for (const f of (out['fields'] as Json[] | undefined) ?? []) {
        cleanField(f, top);
        earlier.set(f['key'] as string, f);
      }
      return out;
    });
    return {
      ...stepRest,
      ...(stepIf !== undefined && !orphan(stepIf, top) ? { showIf: stepIf } : {}),
      sections,
    } as StoredStep;
  });
}

/** An option's code from its label: MARRIED_FILING_JOINTLY. */
function codeOf(label: string, taken: Set<string>, n: number): string {
  let code = label
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  if (!/^[A-Z0-9]/.test(code)) code = `OPTION_${String(n + 1)}`;
  let unique = code;
  for (let i = 2; taken.has(unique); i++) unique = `${code}_${String(i)}`;
  taken.add(unique);
  return unique;
}

/** The options, keeping the codes of options whose label is unchanged. */
function optionsOf(labels: string[], before: unknown): { value: string; label: string }[] {
  const known = new Map<string, string>();
  for (const o of Array.isArray(before) ? (before as Json[]) : []) {
    if (typeof o['label'] === 'string' && typeof o['value'] === 'string') {
      known.set(o['label'], o['value']);
    }
  }
  const taken = new Set<string>();
  return labels.map((label, n) => {
    const kept = known.get(label);
    if (kept && !taken.has(kept)) {
      taken.add(kept);
      return { ...((before as Json[]).find((o) => o['value'] === kept) ?? {}), value: kept, label };
    }
    return { value: codeOf(label, taken, n), label };
  });
}

/** A new field of the builder's type, with the engine's defaults. */
function freshField(q: Question): Json {
  const base = { key: q.key, label: q.label, required: q.required };
  switch (q.type) {
    case 'SHORT_ANSWER':
      return { ...base, type: 'text', maxLength: 1000 };
    case 'PARAGRAPH':
      return { ...base, type: 'textarea', maxLength: INTAKE_LIMITS.maxText };
    case 'MULTIPLE_CHOICE':
      return { ...base, type: 'radio' };
    case 'CHECKBOXES':
      return { ...base, type: 'checkboxes' };
    case 'DROPDOWN':
      return { ...base, type: 'select' };
    case 'DATE':
      return { ...base, type: 'date', past: false };
    case 'FILE_UPLOAD':
      return { ...base, type: 'upload', notAvailable: true, maxFiles: 10 };
    case 'NUMBER':
      return { ...base, type: 'number', min: -1_000_000_000, max: 1_000_000_000 };
    case 'CURRENCY':
      return { ...base, type: 'currency', min: 0, max: INTAKE_LIMITS.maxCents };
    case 'EMAIL':
      return { ...base, type: 'email' };
    case 'PHONE':
      return { ...base, type: 'phone' };
    case 'YES_NO':
      return { ...base, type: 'yesNo' };
    case 'INSTRUCTION_TEXT':
      return { key: q.key, type: 'info', label: q.label, required: false };
    default:
      throw signatureRefused();
  }
}

/** The engine's condition: a choice's label is read as that option's code. */
function conditionOf(q: Question, byKey: Map<string, Question>, codes: Map<string, Json[]>) {
  if (!q.showIf) return undefined;
  const { questionKey, equals } = q.showIf;
  if (typeof equals !== 'string') return { field: questionKey, equals };
  const target = byKey.get(questionKey);
  const options = codes.get(questionKey) ?? [];
  const match = options.find((o) => o['label'] === equals || o['value'] === equals);
  return {
    field: questionKey,
    equals: match && target && CHOICE.includes(target.type) ? match['value'] : equals,
  };
}

function settingsOf(input: FormSettingsInput | undefined, before: unknown): FormSettingsStored {
  const kept = ((before as { formSettings?: FormSettingsStored } | null)?.formSettings ??
    {}) as FormSettingsStored;
  const out: FormSettingsStored = { ...kept };
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v !== undefined) (out as Json)[k] = v;
  }
  out.requireSignature = input?.requireSignature ?? kept.requireSignature ?? false;
  return out;
}

/**
 * The definition a draft stores: the builder's sections over the form's current definition
 * (`before`, null for a new form). Sections left out keep the current ones.
 */
export function toDefinition(
  input: {
    title: string;
    description?: string | null;
    sections?: Section[];
    settings?: FormSettingsInput;
  },
  before: unknown,
): StoredDefinition {
  const prev = (before ?? {}) as Partial<StoredDefinition>;
  const settings = settingsOf(input.settings, before);
  const description =
    input.description === undefined ? prev.subtitle : (input.description ?? undefined);
  if (!input.sections) {
    return {
      title: input.title,
      ...(description ? { subtitle: description } : {}),
      steps: prev.steps ?? [],
      formSettings: settings,
    };
  }
  const existing = fieldsByKey(before);
  const prevSteps = (prev.steps ?? []) as StoredStep[];
  const oldSections = sectionsByKey(prevSteps);
  const all = input.sections.flatMap((s) => s.questions);
  const byKey = new Map(all.map((q) => [q.key, q]));
  const codes = new Map<string, Json[]>();
  const allRequired = settings.requireAllQuestions === true;

  const field = (q: Question): Json | null => {
    const old = existing.get(q.key);
    const keep = old && TYPE_OF_ENGINE[old['type'] as string] === q.type;
    if (q.type === 'SECTION_BREAK' && !keep) return null;
    if (q.type === 'SIGNATURE') throw signatureRefused();
    const f: Json = keep ? { ...old } : freshField(q);
    f['label'] = q.label;
    if (f['type'] === 'info') {
      f['text'] = q.help ?? '';
    } else {
      f['required'] = allRequired || q.required;
      if (q.help) f['help'] = q.help;
      else delete f['help'];
    }
    if (['radio', 'select', 'checkboxes'].includes(f['type'] as string)) {
      f['options'] = optionsOf(q.options ?? [], old?.['options']);
      codes.set(q.key, f['options'] as Json[]);
    }
    return f;
  };

  // Options first, so a condition can read a later question's codes too (publish refuses that).
  const fields = new Map(all.map((q) => [q.key, field(q)]));
  const engineSections = input.sections.map((s) => {
    const parts: Json[] = [];
    // A section the form had keeps what the builder doesn't show: its condition (#74), and no
    // title of its own where the builder showed its step's title.
    const old = oldSections.get(s.key);
    const { subtitle: _subtitle, fields: _fields, ...kept } = old?.section ?? {};
    const untitled = old?.section['title'] === '' && s.title === prevSteps[old.step]?.title;
    let current: Json = {
      ...kept,
      key: s.key,
      title: untitled ? '' : s.title,
      ...(s.description ? { subtitle: s.description } : {}),
      fields: [] as Json[],
    };
    parts.push(current);
    for (const q of s.questions) {
      const f = fields.get(q.key);
      if (f === null) {
        current = {
          key: q.key,
          title: q.label,
          ...(q.help ? { subtitle: q.help } : {}),
          fields: [] as Json[],
        };
        parts.push(current);
        continue;
      }
      const showIf = conditionOf(q, byKey, codes);
      if (showIf) f!['showIf'] = showIf;
      // Not shown in the builder, so not removed there either.
      else if (!builderCannotEdit(f!['showIf'])) delete f!['showIf'];
      (current['fields'] as Json[]).push(f!);
    }
    // A section break at the very start leaves the section's own part empty.
    return parts.filter((p, i) => i === parts.length - 1 || (p['fields'] as Json[]).length > 0);
  });

  if (prevSteps.some((step) => step.review)) {
    return {
      title: input.title,
      ...(description ? { subtitle: description } : {}),
      steps: dropOrphanConditions(keptSteps(prevSteps, input.sections, engineSections)),
      formSettings: settings,
    };
  }
  const per = Math.ceil(engineSections.length / MAX_STEPS) || 1;
  const steps: StoredDefinition['steps'] = [];
  for (let i = 0; i < input.sections.length; i += per) {
    const group = input.sections.slice(i, i + per);
    const first = group[0]!;
    steps.push({
      key: first.key,
      title: first.title,
      ...(first.description ? { subtitle: first.description } : {}),
      review: false,
      sections: engineSections.slice(i, i + per).flat(),
    });
  }
  return {
    title: input.title,
    ...(description ? { subtitle: description } : {}),
    steps: dropOrphanConditions(steps),
    formSettings: settings,
  };
}

export class FormIncompleteError extends BadRequestException {
  constructor(problems: string[]) {
    super({
      code: 'FORM_INCOMPLETE',
      message: problems[0] ?? 'The form is not complete',
      details: { problems: problems.slice(0, 20) },
    });
  }
}

/**
 * The definition as it is published: the engine's key and version added, checked by the engine's
 * schema. Throws 400 FORM_INCOMPLETE with the problems a person can fix first.
 */
export function publishable(
  stored: unknown,
  meta: { key: IntakeFormKey; version: number; title: string },
): IntakeFormDefinition {
  const def: Json = { ...((stored ?? {}) as Json), key: meta.key, version: meta.version };
  def['title'] = meta.title;
  const problems: string[] = [];
  const steps = (def['steps'] as StoredDefinition['steps'] | undefined) ?? [];
  const fields = steps.flatMap((s) => s.sections.flatMap((c) => (c['fields'] as Json[]) ?? []));
  if (fields.length === 0) problems.push('Add at least one question');
  for (const step of steps) {
    for (const section of step.sections) {
      if (((section['fields'] as Json[]) ?? []).length === 0) {
        problems.push(`Add a question to "${String(section['title'])}" or remove it`);
      }
    }
  }
  for (const f of fields) {
    const label = typeof f['label'] === 'string' ? f['label'].trim() : '';
    if (!label) problems.push('Every question needs a label');
    const options = f['options'];
    if (['radio', 'select', 'checkboxes'].includes(f['type'] as string)) {
      const n = Array.isArray(options) ? options.length : 0;
      if (n < (f['type'] === 'radio' ? 2 : 1)) {
        problems.push(
          `Add ${f['type'] === 'radio' ? 'at least two options' : 'an option'} to "${label}"`,
        );
      }
    }
  }
  if (problems.length) throw new FormIncompleteError([...new Set(problems)]);
  const parsed = IntakeFormDefinition.safeParse(def);
  if (!parsed.success) {
    throw new FormIncompleteError(parsed.error.issues.map((i) => i.message));
  }
  // Keep formSettings next to the engine's fields (the engine's schema drops unknown keys).
  return { ...parsed.data, ...(def['formSettings'] ? { formSettings: def['formSettings'] } : {}) };
}
