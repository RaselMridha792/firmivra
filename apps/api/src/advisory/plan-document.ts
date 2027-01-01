import { PayloadTooLargeException } from '@nestjs/common';
import {
  EMPTY_PLAN_DOC,
  PLAN_DOC_LIMITS,
  PlanDoc,
  planDocBytes,
  planDocIsEmpty,
  planSections,
} from '@firmivra/types';

// Business Advisory Review 3 BP-05: what the editor keeps in `advisory_plans.document`, and what a
// version keeps of it. The column is shared: the editor's own key is `layout` (the pages, with the
// save's own facts beside them), and the plan builder keeps its outline under `sections`. A save
// changes its own key only, so neither overwrites the other. A version keeps the pages without the
// save's facts, so two versions compare by what was written.

const FORMAT = 1;

export interface StoredPlanDoc {
  document: PlanDoc;
  revision: number;
  savedAt: string | null;
  savedByUserId: string | null;
}

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const layoutOf = (stored: unknown) => objectOf(objectOf(stored)['layout']);

/** The document of a stored value; an empty one where none is, or of a format this code does not know. */
export function planDocOf(stored: unknown): PlanDoc {
  const layout = layoutOf(stored);
  if (layout['format'] !== FORMAT) return EMPTY_PLAN_DOC;
  const parsed = PlanDoc.safeParse(layout['document']);
  return parsed.success ? parsed.data : EMPTY_PLAN_DOC;
}

export function storedPlanDoc(stored: unknown): StoredPlanDoc {
  const s = layoutOf(stored);
  return {
    document: planDocOf(stored),
    revision: typeof s['revision'] === 'number' ? s['revision'] : 0,
    savedAt: typeof s['savedAt'] === 'string' ? s['savedAt'] : null,
    savedByUserId: typeof s['savedByUserId'] === 'string' ? s['savedByUserId'] : null,
  };
}

/** The column with the editor's own key replaced; every other key stays as `before` has it. */
export const toStore = (before: unknown, s: StoredPlanDoc): Record<string, unknown> => ({
  ...objectOf(before),
  layout: { format: FORMAT, ...s },
});

/**
 * What a version keeps of the column: every other key as it is (the written sections), and the pages
 * without the save's facts, or no `layout` while nothing is on them. Of a kept value it is the same
 * value, so a plan and its version compare by what was written.
 */
export function keptPlanDoc(stored: unknown): Record<string, unknown> {
  const { layout: _layout, ...rest } = objectOf(stored);
  const document = planDocOf(stored);
  return planDocIsEmpty(document) ? rest : { ...rest, layout: { format: FORMAT, document } };
}

/** BP-12: the plan's executive summary in the builder's sections; null on a plan without one. */
export const summaryOf = (planType: string | null | undefined, stored: unknown) =>
  planSections(planType, objectOf(stored)).find((s) => s.key === 'EXECUTIVE_SUMMARY') ?? null;

/** The column with the executive summary's words replaced, and nothing else. */
export const withSummary = (
  planType: string | null,
  before: unknown,
  words: string | null,
): Record<string, unknown> => ({
  ...objectOf(before),
  sections: planSections(planType, objectOf(before)).map(({ key, included, text }) => ({
    key,
    included,
    text: key === 'EXECUTIVE_SUMMARY' ? words : text,
  })),
});

/** 413 DOCUMENT_TOO_LARGE: more than the plan can keep. */
export function assertPlanDocSize(doc: PlanDoc): void {
  if (planDocBytes(doc) > PLAN_DOC_LIMITS.maxBytes)
    throw new PayloadTooLargeException({
      code: 'DOCUMENT_TOO_LARGE',
      message: 'The document is too large to save. Shorten the text or remove some tables.',
    });
}

/** Where a plan's pictures are kept: under the firm's own prefix, in the plan's own folder. */
export const planDocFolder = (businessId: string, planId: string) =>
  `tenant/${businessId}/advisory-plan-documents/${planId}/`;
export const planDocPictureKey = (businessId: string, planId: string, pictureId: string) =>
  `${planDocFolder(businessId, planId)}${pictureId}`;
