/** What Save says when the switch is on and no maximum is entered. */
export const LIMIT_NEEDS_MAXIMUM =
  'Enter the maximum active clients, or turn the workload limit off.';

/**
 * Staff Review 3 R06: the switch is on and there is no maximum to compare with. The API and the
 * database refuse the same.
 */
export const limitProblem = (on: boolean, maximum: string): string | null =>
  on && !maximum.trim() ? LIMIT_NEEDS_MAXIMUM : null;

/** What the switch does, in the state it is in. */
export const limitNote = (on: boolean): string =>
  on
    ? 'On: going over the maximum warns whoever assigns the client. It never blocks.'
    : 'Off: no warning and no block, whatever the maximum says.';
