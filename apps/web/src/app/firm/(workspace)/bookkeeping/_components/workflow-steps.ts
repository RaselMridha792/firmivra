import { WORKFLOW_STEP_LENGTH, WORKFLOW_STEPS_MAX } from '@firmivra/types';

/** M11: the steps typed one on each line, blank lines left out. */
export const stepsFrom = (words: string): string[] =>
  words
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

/** Why these steps cannot start a workflow, or null when they can. */
export function stepsProblem(steps: string[]): string | null {
  if (steps.length === 0) return 'Add at least one step.';
  if (steps.length > WORKFLOW_STEPS_MAX) return `Use up to ${WORKFLOW_STEPS_MAX} steps.`;
  const long = steps.findIndex((s) => s.length > WORKFLOW_STEP_LENGTH);
  return long < 0 ? null : `Step ${long + 1} is longer than ${WORKFLOW_STEP_LENGTH} characters.`;
}

const start = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
const day = (d: Date) => d.toISOString().slice(0, 10);

/** This month and the twelve before it, newest first. */
export const monthOptions = (now: Date) =>
  Array.from({ length: 13 }, (_, i) => {
    const d = start(now.getFullYear(), now.getMonth() - i);
    return {
      value: day(d),
      label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    };
  });

/** This quarter and the seven before it, newest first. */
export const quarterOptions = (now: Date) =>
  Array.from({ length: 8 }, (_, i) => {
    const d = start(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 - i * 3);
    return { value: day(d), label: `Q${d.getUTCMonth() / 3 + 1} ${d.getUTCFullYear()}` };
  });
