import type { CreateRequestTemplateRequest } from '@firmivra/types';

/**
 * R3-R06: a firm request list typed one document per line in Templates. Blank lines are dropped,
 * a line ending in "(optional)" is not required, and the list is cut at the API's 100 items.
 */
export function requestListBody(name: string, lines: string): CreateRequestTemplateRequest | null {
  const items = lines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 100)
    .map((l) => {
      const optional = /\(optional\)$/i.test(l);
      const title = (optional ? l.replace(/\(optional\)$/i, '') : l).trim().slice(0, 200);
      return { title, required: !optional };
    })
    .filter((i) => i.title);
  const trimmed = name.trim().slice(0, 100);
  return trimmed && items.length ? { name: trimmed, owner: 'FIRM', items } : null;
}

/** Where a linked kind's module templates are made, for the kinds that have their own page. */
export const SETUP_ROUTE = {
  TASK: { href: '/tasks/templates/new', label: 'Create a task template' },
  INTAKE_ORGANIZER: { href: '/intake-forms/templates', label: 'Open Intake Form templates' },
} as const;
