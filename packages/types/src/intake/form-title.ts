import type { IntakeFormKey } from './definition.js';
import { INTAKE_FORMS } from './forms/index.js';

/** The names the firm's builder gives a new form before the firm names it (R03). */
export const PLACEHOLDER_FORM_TITLES = ['Untitled Intake Form', 'Untitled Form Template'] as const;

/**
 * R03: a form still called by a placeholder ("Untitled Intake Form", also as "Copy of ...") or by
 * nothing. Such a form may not be published, and a client never sees that name.
 */
export function isPlaceholderFormTitle(title: string | null | undefined): boolean {
  const name = (title ?? '')
    .trim()
    .replace(/^(copy of\s+)+/i, '')
    .toLowerCase();
  return name === '' || PLACEHOLDER_FORM_TITLES.some((p) => p.toLowerCase() === name);
}

/**
 * R03: the title a client or visitor sees: the firm's own name for the form, or, while it is still
 * a placeholder, the built-in form's title for its kind (e.g. "Tax Preparation Intake Form").
 */
export function clientFormTitle(title: string | null | undefined, kind: IntakeFormKey): string {
  if (!isPlaceholderFormTitle(title)) return title!.trim();
  return INTAKE_FORMS[kind]?.title ?? 'Intake Form';
}
