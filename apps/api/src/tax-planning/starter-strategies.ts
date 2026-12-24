import type { TxClient } from '@firmivra/db';
import type { StrategyCategory, TaskPriority } from '@firmivra/types';

/** One strategy of the starter set, in the words the strategy library shows. */
export interface StarterStrategy {
  name: string;
  category: StrategyCategory;
  defaultPriority: TaskPriority;
  description: string;
  /** The eligibility criteria, in plain sentences. */
  eligibility: string[];
  /** Plan figures (keys of the input catalog) the strategy and its screening rule read. */
  requiredInputs: string[];
  requiredDocuments: string[];
  implementationChecklist: string[];
}

/**
 * Tax Planning Review 3 (R13): the starter strategies every new firm's library begins with. They
 * are the two strategies the seed gives the first firms, each reading the figure its screening
 * rule reads (screening.service.ts), so a new firm's screening finds opportunities from day one.
 * They are copied into the firm as its own rows: the firm renames, edits, deactivates or archives
 * them like any strategy it added itself, and nothing here is read again after the copy.
 */
export const STARTER_STRATEGIES: readonly StarterStrategy[] = [
  {
    name: 'Maximize retirement contributions',
    category: 'RETIREMENT',
    defaultPriority: 'HIGH',
    description:
      'Raise contributions to a workplace plan or an IRA toward the annual limit to lower taxable income.',
    eligibility: [
      'Has earned income',
      'Retirement contributions so far are below the annual limit',
    ],
    requiredInputs: ['agi', 'retirement_contributions'],
    requiredDocuments: ['Year-to-date retirement contribution statement', 'Most recent pay stubs'],
    implementationChecklist: [
      'Confirm the contribution limit for the year',
      'Confirm the client can afford a larger contribution',
      'Raise the plan deferral or make a contribution before the deadline',
    ],
  },
  {
    name: 'Evaluate HSA contributions',
    category: 'DEDUCTIONS',
    defaultPriority: 'MEDIUM',
    description:
      'Contribute to a health savings account up to the annual limit when the client has a qualifying high-deductible health plan.',
    eligibility: [
      'Covered by a qualifying high-deductible health plan',
      'HSA contributions so far are below the annual limit',
    ],
    requiredInputs: ['agi', 'hsa_contributions'],
    requiredDocuments: [
      'HSA contribution statement',
      'Proof of high-deductible health plan coverage',
    ],
    implementationChecklist: [
      'Confirm the client has a qualifying high-deductible health plan',
      'Confirm the contribution limit for the year',
      'Make or raise the HSA contribution before the deadline',
    ],
  },
];

/** The rows the starter set becomes in a firm: the shape the strategy library itself writes. */
export const starterStrategyRows = (businessId: string) =>
  STARTER_STRATEGIES.map((s) => ({
    businessId,
    name: s.name,
    category: s.category,
    description: s.description,
    defaultPriority: s.defaultPriority,
    eligibility: { criteria: s.eligibility },
    requiredInputs: s.requiredInputs,
    requiredDocuments: s.requiredDocuments,
    implementationChecklist: s.implementationChecklist.map((label) => ({ label })),
  }));

/**
 * Copies the starter set into a firm that has no strategy of its own yet, in the firm's own scope
 * (`tx`). A firm with any strategy, also an archived one, is left exactly as it is, so this is
 * safe to run again for a new firm and never touches an existing firm's library. Returns how many
 * rows it added.
 */
export async function addStarterStrategies(tx: TxClient, businessId: string): Promise<number> {
  const has = await tx.taxPlanningStrategy.findFirst({
    where: { businessId },
    select: { id: true },
  });
  if (has) return 0;
  const { count } = await tx.taxPlanningStrategy.createMany({
    data: starterStrategyRows(businessId),
    skipDuplicates: true,
  });
  return count;
}
