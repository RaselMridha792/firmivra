// M11: the step rules, shared with the other checklists that start from a template (M12).
export { stepsFrom, stepsProblem } from '../../../../../components/template-steps';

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
