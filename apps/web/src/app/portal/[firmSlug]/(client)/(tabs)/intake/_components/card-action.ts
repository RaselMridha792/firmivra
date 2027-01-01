/**
 * Intake Forms Review 3 (IF-N3): one primary action per card, by where the form stands: Start a
 * new one, Continue a saved draft, Fix and Resubmit one sent back, View Submission once it is in.
 */
export function cardAction(
  status: string,
  version = 1,
): { label: string; tone: 'primary' | 'quiet' } {
  if (status === 'NEEDS_CORRECTION') return { label: 'Fix and Resubmit', tone: 'primary' };
  if (status === 'IN_PROGRESS') return { label: 'Continue', tone: 'primary' };
  if (status === 'SENT') return { label: version > 1 ? 'Continue' : 'Start', tone: 'primary' };
  if (['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'].includes(status))
    return { label: 'View Submission', tone: 'quiet' };
  return { label: 'View', tone: 'quiet' };
}
