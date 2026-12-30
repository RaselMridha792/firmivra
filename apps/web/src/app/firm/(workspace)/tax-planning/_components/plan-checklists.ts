import type { TaxPlanDetail } from '@firmivra/types';
import type { ChecklistChoice } from '../../../../../components/checklist-from-template';

/** The longest title a task takes. */
const TITLE_LIMIT = 200;

const CHECKLISTS = {
  discovery: 'Discovery checklist',
  review: 'Strategy review checklist',
  implementation: 'Implementation checklist',
} as const;
export type PlanChecklistKind = keyof typeof CHECKLISTS;

/** M13: one separate checklist of a plan, named so it is told apart in Tasks. */
export const planChecklist = (kind: PlanChecklistKind, planName: string): ChecklistChoice => ({
  value: kind,
  label: CHECKLISTS[kind],
  title: `${CHECKLISTS[kind]}: ${planName}`.slice(0, TITLE_LIMIT),
});

/** Before the internal review a plan needs its discovery; from then on its strategy review. */
export const workChecklists = (
  status: TaxPlanDetail['status'],
): [PlanChecklistKind, PlanChecklistKind] =>
  status === 'DRAFT' || status === 'SCHEDULED' || status === 'IN_PROGRESS'
    ? ['discovery', 'review']
    : ['review', 'discovery'];
