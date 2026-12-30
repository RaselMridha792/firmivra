/** The tax return a message or an organizer is about, as its words name it. */
export interface ReturnWords {
  taxYear: number;
  /** "Personal Tax Return". */
  title: string;
}

/** Templates Review 3 M10: a return's own year and type, filled into a template's words. */
export const returnWords =
  (r: ReturnWords) =>
  (text: string): string =>
    text.replaceAll('[Tax Year]', String(r.taxYear)).replaceAll('[Return Type]', r.title);

/**
 * Templates Review 3 M05: what an intake form itself knows, filled into a template's words. The
 * form's email always carries its own secure link under the words, so [Organizer Link] points to
 * it; the link is made only when the email goes. Anything else unknown stays a [Field] for staff to replace.
 */
export const formWords =
  (form: { dueOn: string | null; emailed: boolean; taxReturn?: ReturnWords | undefined }) =>
  (text: string): string => {
    const due = form.dueOn
      ? new Date(`${form.dueOn}T12:00:00Z`).toLocaleDateString('en-US', {
          timeZone: 'UTC',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : null;
    const linked = form.emailed ? text.replaceAll('[Organizer Link]', 'the link below') : text;
    const dated = due ? linked.replaceAll('[Due Date]', due) : linked;
    return form.taxReturn ? returnWords(form.taxReturn)(dated) : dated;
  };
