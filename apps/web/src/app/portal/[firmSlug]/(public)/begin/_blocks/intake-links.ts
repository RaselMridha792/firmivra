import type { IntakeLink } from '@firmivra/types';
import type { Fill } from './intake-fields';

/**
 * An info field's links, filled in (Intake guide A AT-06.1). A link for one year's edition shows
 * only for a tax year before this one: the IRS has no PDF for a year until its edition is out.
 */
export function shownLinks(
  links: readonly IntakeLink[] | undefined,
  fill: Fill,
  thisYear = new Date().getFullYear(),
): { label: string; href: string }[] {
  const year = Number(fill('{taxYear}'));
  return (links ?? []).flatMap((l) =>
    l.pastYearOnly && !(Number.isInteger(year) && year < thisYear)
      ? []
      : [{ label: fill(l.label), href: fill(l.href) }],
  );
}
