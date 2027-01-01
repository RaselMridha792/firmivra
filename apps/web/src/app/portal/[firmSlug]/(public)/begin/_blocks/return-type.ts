import type { IntakeAnswers } from '@firmivra/types';

/**
 * Intake guide A AT-07.3: the return the client asked for (Annual Tax's `returnTypes`), shown
 * beside the agreement: "Personal", "Business" or "Both". Both boxes ticked is "Both" too. Null
 * for a form that doesn't ask, or before the client answers.
 */
export function returnTypeLabel(answers: IntakeAnswers): 'Personal' | 'Business' | 'Both' | null {
  const chosen = answers['returnTypes'];
  if (!Array.isArray(chosen)) return null;
  const has = (type: string) => (chosen as unknown[]).includes(type);
  if (has('BOTH') || (has('PERSONAL') && has('BUSINESS'))) return 'Both';
  if (has('PERSONAL')) return 'Personal';
  return has('BUSINESS') ? 'Business' : null;
}
