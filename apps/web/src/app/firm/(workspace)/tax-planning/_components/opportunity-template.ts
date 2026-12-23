import type { PlanningStrategy } from '@firmivra/types';
import type { OpportunityDraft } from './opportunity-fields';

/** The most checks and documents an opportunity takes (the API's limits). */
const MOST = 20;

/**
 * R13 (Review 3): a draft started from a library strategy, the opportunity's template: its
 * criteria as checks still to confirm (each takes a reason), its checklist as the recommended
 * actions and its documents. The reasoning staff already typed (why, the figures, the basis) is
 * kept.
 */
export const draftFromStrategy = (
  strategy: Pick<PlanningStrategy, 'eligibility' | 'implementationChecklist' | 'requiredDocuments'>,
  draft: OpportunityDraft,
): OpportunityDraft => ({
  ...draft,
  actions: strategy.implementationChecklist.slice(0, MOST).join('\n'),
  eligibility: strategy.eligibility
    .slice(0, MOST)
    .map((text) => ({ text, met: false, reason: '' })),
  documents: strategy.requiredDocuments.slice(0, MOST).join('\n'),
});
