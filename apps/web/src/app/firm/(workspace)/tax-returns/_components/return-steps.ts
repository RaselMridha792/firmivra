import { type MessageTemplateDetail, TaxWorkflowStructure } from '@firmivra/types';
import { taskTemplateSteps } from '../../../../../components/template-steps';

export type ReturnSection = 'PREPARATION' | 'REVIEW';
/** Every part of the template at once. */
export const ALL_PARTS = 'all';

/** The parts a template offers: a Tax Workflow's sections, or a Task template's steps as one. */
export function templateParts(
  t: Pick<MessageTemplateDetail, 'structure' | 'linkedTemplate' | 'body'>,
): { title: string; items: string[] }[] {
  const workflow = TaxWorkflowStructure.safeParse(t.structure);
  if (workflow.success) return workflow.data.sections;
  const items = taskTemplateSteps(t);
  return items.length > 0 ? [{ title: 'Steps', items }] : [];
}

/** The part this checklist starts with: the one named after it, else every part. */
export function partFor(section: ReturnSection, parts: readonly { title: string }[]): string {
  const at = parts.findIndex((p) =>
    (section === 'PREPARATION' ? /\bprepar/i : /\breview/i).test(p.title),
  );
  return at < 0 ? ALL_PARTS : String(at);
}
