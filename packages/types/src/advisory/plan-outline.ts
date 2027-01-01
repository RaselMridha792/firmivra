import { z } from 'zod';

// Business Advisory Review 3 BP-02, BP-03: the two kinds of business plan and their sections. A
// plan keeps its sections in `advisory_plans.document` under `sections`, in the order they print.
// Other top keys of that document belong to the page editor (BP-05, BP-08, BP-13).

export const ADVISORY_PLAN_KINDS = ['REGULAR', 'COMPREHENSIVE'] as const;
export type AdvisoryPlanKind = (typeof ADVISORY_PLAN_KINDS)[number];
export const ADVISORY_PLAN_KIND_LABELS: Record<AdvisoryPlanKind, string> = {
  REGULAR: 'Regular',
  COMPREHENSIVE: 'Comprehensive',
};
/** What each kind covers, for the choice in step 1. */
export const ADVISORY_PLAN_KIND_TEXT: Record<AdvisoryPlanKind, string> = {
  REGULAR: 'Profile, assessment, strategy, goals, actions and review.',
  COMPREHENSIVE:
    'Everything in Regular, plus a written plan: executive summary, market, operations, projections, risks and more.',
};
/** `planType` was free text before BP-02: any older type is a Regular plan. */
export const planKindOf = (planType: string | null | undefined): AdvisoryPlanKind =>
  planType === 'COMPREHENSIVE' ? 'COMPREHENSIVE' : 'REGULAR';
/** The type as people read it; an older plan keeps its own words. */
export const planTypeLabel = (planType: string | null | undefined): string | null =>
  !planType
    ? null
    : planType === 'REGULAR' || planType === 'COMPREHENSIVE'
      ? ADVISORY_PLAN_KIND_LABELS[planType]
      : planType;

export const AdvisoryPlanSectionKey = z.enum([
  // Regular: what the five steps hold.
  'PROFILE',
  'ASSESSMENT',
  'STRATEGY',
  'GOALS',
  'ACTIONS',
  // Comprehensive: the written plan.
  'EXECUTIVE_SUMMARY',
  'COMPANY_OWNERSHIP',
  'OFFERINGS',
  'MARKET_COMPETITION',
  'MARKETING_SALES',
  'OPERATIONS_STAFFING',
  'MILESTONES',
  'FINANCIAL_PROJECTIONS',
  'FUNDING',
  'RISKS',
  'APPENDICES',
]);
export type AdvisoryPlanSectionKey = z.infer<typeof AdvisoryPlanSectionKey>;

export interface AdvisoryPlanOutlineItem {
  key: AdvisoryPlanSectionKey;
  title: string;
  /** The builder step (1 to 5) it is written in. */
  step: 1 | 2 | 3 | 4 | 5;
  /** What to write, shown under the title. */
  hint: string;
  /** Not needed to finalize. */
  optional?: true;
  /** Left out until staff include it. */
  offByDefault?: true;
}
const s = (
  key: AdvisoryPlanSectionKey,
  title: string,
  step: AdvisoryPlanOutlineItem['step'],
  hint: string,
  more: Pick<AdvisoryPlanOutlineItem, 'optional' | 'offByDefault'> = {},
): AdvisoryPlanOutlineItem => ({ key, title, step, hint, ...more });

/** Each kind's sections in their standard order. */
export const ADVISORY_PLAN_OUTLINE: Record<AdvisoryPlanKind, readonly AdvisoryPlanOutlineItem[]> = {
  REGULAR: [
    s('PROFILE', 'Business Profile', 1, 'From step 1.', { optional: true }),
    s('ASSESSMENT', 'Financial & Business Assessment', 2, 'From step 2.', { optional: true }),
    s('STRATEGY', 'Strategy', 3, 'From step 3.', { optional: true }),
    s('GOALS', 'Goals', 3, 'From step 3.', { optional: true }),
    s('ACTIONS', 'Action Plan', 4, 'From step 4.', { optional: true }),
  ],
  COMPREHENSIVE: [
    s(
      'EXECUTIVE_SUMMARY',
      'Executive Summary',
      5,
      'The whole plan in a page. Write it last; it prints first.',
    ),
    s(
      'COMPANY_OWNERSHIP',
      'Company & Ownership',
      1,
      'What the company does, its legal form, its history and who owns it.',
    ),
    s('OFFERINGS', 'Products & Services', 1, 'What it sells, to whom, and at what price.'),
    s(
      'MARKET_COMPETITION',
      'Market & Competition',
      2,
      'The market, its size and trend, the competitors and what sets the business apart.',
    ),
    s('MARKETING_SALES', 'Marketing & Sales', 2, 'How it finds, wins and keeps customers.'),
    s(
      'OPERATIONS_STAFFING',
      'Operations & Staffing',
      2,
      'How the work gets done: people, places, suppliers and systems.',
    ),
    s(
      'MILESTONES',
      'Milestones',
      4,
      'The plan’s goals and dates are listed here by themselves. Add any words around them.',
      { optional: true },
    ),
    s(
      'FINANCIAL_PROJECTIONS',
      'Financial Projections & Assumptions',
      2,
      'What is expected, and every assumption behind it. An estimate, not a guarantee.',
    ),
    s('FUNDING', 'Funding', 2, 'How much is needed, what for, and how it is paid back.', {
      optional: true,
      offByDefault: true,
    }),
    s('RISKS', 'Risks', 2, 'What could go wrong, and what the business would do.'),
    s('APPENDICES', 'Appendices', 4, 'Anything the plan refers to: lists, notes, references.', {
      optional: true,
    }),
  ],
};

const SECTION_TEXT = 10_000;
export const AdvisoryPlanSection = z.strictObject({
  key: AdvisoryPlanSectionKey,
  /** False leaves it out of the plan the client gets. */
  included: z.boolean(),
  text: z
    .string()
    .trim()
    .max(SECTION_TEXT, 'Use at most 10,000 characters')
    .transform((v) => v || null)
    .nullable(),
});
export type AdvisoryPlanSection = z.output<typeof AdvisoryPlanSection>;

/**
 * `advisory_plans.document`: a save replaces only the top keys it sends. The order of `sections` is
 * the order they print.
 */
export const AdvisoryPlanDocument = z.strictObject({
  sections: z
    .array(AdvisoryPlanSection)
    .max(AdvisoryPlanSectionKey.options.length)
    .refine((a) => new Set(a.map((x) => x.key)).size === a.length, 'Use each section once')
    .optional(),
});
export type AdvisoryPlanDocument = z.input<typeof AdvisoryPlanDocument>;
/** The same as it is read: the page layout stored beside the sections has its own route, so it is left out. */
export const AdvisoryPlanDocumentView = z.object(AdvisoryPlanDocument.shape);

export type AdvisoryPlanSectionView = AdvisoryPlanOutlineItem & {
  included: boolean;
  text: string | null;
};
/**
 * A plan's sections as it prints them: the saved ones of its kind in their saved order, then any
 * the plan has not saved yet, in the standard order.
 */
export function planSections(
  planType: string | null | undefined,
  document: { sections?: unknown } | null | undefined,
): AdvisoryPlanSectionView[] {
  const outline = ADVISORY_PLAN_OUTLINE[planKindOf(planType)];
  const parsed = z.array(AdvisoryPlanSection).safeParse(document?.sections ?? []);
  const saved = parsed.success ? parsed.data : [];
  const known = new Map(outline.map((o) => [o.key, o]));
  const kept = saved.flatMap((x) => {
    const o = known.get(x.key);
    return o ? [{ ...o, included: x.included, text: x.text }] : [];
  });
  const has = new Set(kept.map((x) => x.key));
  // One not saved yet goes after every section the standard order puts before it.
  const out = [...kept];
  outline.forEach((o, i) => {
    if (has.has(o.key)) return;
    const earlier = new Set(outline.slice(0, i).map((x) => x.key));
    const at = out.findLastIndex((x) => earlier.has(x.key)) + 1;
    out.splice(at, 0, { ...o, included: !o.offByDefault, text: null });
  });
  return out;
}

/** The written sections a Comprehensive plan still needs before it can be finalized. */
export const missingSections = (
  planType: string | null | undefined,
  document: { sections?: unknown } | null | undefined,
) => planSections(planType, document).filter((x) => x.included && !x.optional && !x.text);
/** What the readiness check says about one of them. */
export const sectionTodo = (x: AdvisoryPlanOutlineItem) => `Write “${x.title}” (stage ${x.step})`;
