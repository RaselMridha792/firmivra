import type { IntakeStep } from '@firmivra/types';
import type { LucideIcon } from 'lucide-react';
import type { ReviewLook } from './intake-layout';

/** A review row (or by-step card): its title, the sections it lists, its icon and its line. */
export interface ReviewGroup {
  title: string;
  sections: string[];
  icon: LucideIcon | undefined;
  open: boolean;
  note: string | undefined;
}

/** The step holding any of the sections: a row whose first section was removed keeps the rest. */
export const stepOf = (steps: readonly IntakeStep[], sections: readonly string[]) =>
  steps.find((st) => st.sections.some((s) => sections.includes(s.key)));

/**
 * The review's rows. Client Portal Review 3 R03 and Intake guide A QT-03.1: the look's rows when
 * they name this form's sections, then each section no row names (one the firm added in the form
 * builder) under its own title, so the client sees every answer before signing. A form made in
 * the form builder has its own sections, so its answers are listed step by step.
 */
export function reviewGroups(
  steps: readonly IntakeStep[],
  review: ReviewLook,
  shownFields: ReadonlySet<string>,
): ReviewGroup[] {
  const rows = review.rows?.filter((row) => stepOf(steps, row.sections));
  if (!rows?.length) {
    return steps.map((step) => ({
      title: step.title,
      sections: step.sections.map((s) => s.key),
      icon: review.icons?.[step.key],
      open: false,
      note: review.notes?.[step.key],
    }));
  }
  const named = new Set(rows.flatMap((row) => row.sections));
  // Under the section's own title (its step's would repeat a row's), when a question of it shows.
  const unnamed = steps.flatMap((step) =>
    step.sections.flatMap((s) =>
      named.has(s.key) || !s.fields.some((f) => f.type !== 'info' && shownFields.has(f.key))
        ? []
        : [
            {
              title: s.title,
              sections: [s.key],
              icon: review.icons?.[step.key],
              open: false,
              note: undefined,
            },
          ],
    ),
  );
  const groups = [
    ...rows.map((row) => ({
      title: row.title,
      sections: row.sections,
      icon: row.icon,
      open: row.open === true,
      note: undefined,
    })),
    ...unnamed,
  ];
  if (!review.formOrder) return groups;
  // By each row's first section in the form.
  const order = steps.flatMap((step) => step.sections.map((s) => s.key));
  const place = (group: ReviewGroup) => order.findIndex((key) => group.sections.includes(key));
  return groups.sort((a, b) => place(a) - place(b));
}
