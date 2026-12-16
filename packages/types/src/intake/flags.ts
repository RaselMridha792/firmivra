import { z } from 'zod';
import { intakeRowConditionHolds, shownIntakeAnswers, shownIntakeKeys } from './answers.js';
import {
  fillIntakeText,
  type IntakeField,
  type IntakeFormDefinition,
  type IntakeScalarField,
} from './definition.js';

// Intake guide A (AT-02.3, AT-03.3, AT-03.5, AT-05.4, AT-06.4): answers the form marks for the
// preparer ("Not sure", another person could claim this dependent, a borderline number of months).
// They never stop a submit and the client is not told they are wrong: the firm sees them as a list
// to review on the submitted intake.

/** One answer to review: where it is and what the client chose. */
export const IntakeFlag = z.object({
  /** The step the answer is on. */
  step: z.string(),
  /** `[field]` or `[group, rowIndex, subField]`. */
  path: z.array(z.union([z.string(), z.number()])),
  /** "Dependent 2" for a group row; null for a top-level answer. */
  item: z.string().nullable(),
  /** The question, `{taxYear}` filled in when known. */
  label: z.string(),
  /** The flagged choices' labels, in the form's order. */
  answer: z.array(z.string()).min(1),
});
export type IntakeFlag = z.infer<typeof IntakeFlag>;

type Values = Readonly<Record<string, unknown>>;

/** The labels of this answer's flagged options (none for a field without options). */
function flaggedChoices(f: IntakeField | IntakeScalarField, value: unknown): string[] {
  if (f.type !== 'radio' && f.type !== 'select' && f.type !== 'checkboxes') return [];
  const chosen = Array.isArray(value) ? value : [value];
  return f.options.filter((o) => o.flag && chosen.includes(o.value)).map((o) => o.label);
}

/**
 * Every shown answer whose choice is flagged, in the form's order. A hidden field (its step,
 * section, own condition or, in a group row, the row's condition) is never listed.
 */
export function flaggedAnswers(
  definition: IntakeFormDefinition,
  answers: Values,
  values: { taxYear?: number | null } = {},
): IntakeFlag[] {
  const { fields: shown } = shownIntakeKeys(definition, answers);
  const earlier = shownIntakeAnswers(definition, answers);
  const label = (text: string) => fillIntakeText(text, values);
  const flags: IntakeFlag[] = [];
  for (const step of definition.steps) {
    for (const section of step.sections) {
      for (const f of section.fields) {
        if (!shown.has(f.key)) continue;
        const value = answers[f.key];
        if (f.type === 'group') {
          if (!Array.isArray(value)) continue;
          value.forEach((row: unknown, index) => {
            if (typeof row !== 'object' || row === null) return;
            const cells = row as Values;
            for (const sub of f.fields) {
              if (!intakeRowConditionHolds(f, sub, cells, earlier)) continue;
              const answer = flaggedChoices(sub, cells[sub.key]);
              if (answer.length === 0) continue;
              flags.push({
                step: step.key,
                path: [f.key, index, sub.key],
                item: `${f.itemLabel} ${String(index + 1)}`,
                label: label(sub.label),
                answer,
              });
            }
          });
          continue;
        }
        const answer = flaggedChoices(f, value);
        if (answer.length === 0) continue;
        flags.push({ step: step.key, path: [f.key], item: null, label: label(f.label), answer });
      }
    }
  }
  return flags;
}
