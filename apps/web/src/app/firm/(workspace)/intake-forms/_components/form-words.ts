/** The tax return a message or an organizer is about, as its words name it. */
export interface ReturnWords {
  taxYear: number;
  /** "Personal Tax Return". */
  title: string;
}

/** Templates Review 3 M10: a return's own year and type, by the field each fills. */
export const returnValues = (r: ReturnWords): Record<string, string> => ({
  'Tax Year': String(r.taxYear),
  'Return Type': r.title,
});

/**
 * Templates Review 3 M05: what an intake form itself knows, by the field each fills. The
 * form's email always carries its own secure link under the words, so [Organizer Link] points to
 * it; the link is made only when the email goes. Any other field is for staff to fill.
 */
export const formValues = (form: {
  dueOn: string | null;
  emailed: boolean;
  taxReturn?: ReturnWords | undefined;
}): Record<string, string> => {
  const due = form.dueOn
    ? new Date(`${form.dueOn}T12:00:00Z`).toLocaleDateString('en-US', {
        timeZone: 'UTC',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;
  return {
    ...(form.emailed ? { 'Organizer Link': 'the link below' } : {}),
    ...(due ? { 'Due Date': due } : {}),
    ...(form.taxReturn ? returnValues(form.taxReturn) : {}),
  };
};
