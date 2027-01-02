import {
  type MessageTemplateDetail,
  WORKFLOW_STEP_LENGTH,
  WORKFLOW_STEPS_MAX,
} from '@firmivra/types';
import { toPlainText } from './template-text';

/** The steps typed one on each line, blank lines left out. */
export const stepsFrom = (words: string): string[] =>
  words
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

/** Why these steps cannot start a checklist, or null when they can. */
export function stepsProblem(steps: string[]): string | null {
  if (steps.length === 0) return 'Add at least one step.';
  if (steps.length > WORKFLOW_STEPS_MAX) return `Use up to ${WORKFLOW_STEPS_MAX} steps.`;
  const long = steps.findIndex((s) => s.length > WORKFLOW_STEP_LENGTH);
  return long < 0 ? null : `Step ${long + 1} is longer than ${WORKFLOW_STEP_LENGTH} characters.`;
}

/**
 * The steps a Task template offers: those of the task template it stands for, else its own
 * content, one step on each line (as the starter checklist is written).
 */
export const taskTemplateSteps = (
  t: Pick<MessageTemplateDetail, 'linkedTemplate' | 'body'>,
): string[] =>
  t.linkedTemplate?.steps.length
    ? t.linkedTemplate.steps
    : stepsFrom(toPlainText(t.body)).map((s) => s.replace(/^•\s*/, ''));
