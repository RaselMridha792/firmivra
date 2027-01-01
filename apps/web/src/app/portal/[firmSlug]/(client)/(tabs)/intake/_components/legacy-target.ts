import { INTAKE_EDITABLE_STATUSES, type MyIntakeListItem } from '@firmivra/types';
import { FORMS } from './forms';

/**
 * Where an old per-service address (`/intake/annual-tax`) goes now (R03, duplicate routes retired):
 * the client's open form of that kind, else the Intake Forms list; null for an unknown address.
 */
export function legacyIntakeTarget(
  slug: string,
  path: string,
  items: Pick<MyIntakeListItem, 'id' | 'form' | 'status'>[],
): string | null {
  const entry = FORMS.find((f) => f.path === path);
  if (!entry) return null;
  const open = items.find(
    (i) =>
      i.form === entry.key && (INTAKE_EDITABLE_STATUSES as readonly string[]).includes(i.status),
  );
  return open ? `/${slug}/intake/${open.id}` : `/${slug}/intake`;
}
