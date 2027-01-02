import type { AdvisoryServiceOption } from '@firmivra/types';

/** A catalog entry the Recommendation search offers: a Business Development service or package. */
export interface CatalogMatch {
  kind: 'service' | 'package';
  name: string;
  /** The service's primary focus category (Services & Pricing), to fill Category. */
  category: string | null;
  /** What else it is: a service's packages, or the services a package includes. */
  detail: string;
}

/**
 * Business Advisory Review 3 BA-05: the firm's Business Development services and the active
 * packages that include them (Services & Pricing) that match what was typed, to choose from. A
 * name starting with the words comes first. Nothing typed, nothing offered; a custom entry stays.
 */
export function catalogMatches(
  options: readonly AdvisoryServiceOption[],
  typed: string,
  limit = 8,
): CatalogMatch[] {
  const term = typed.trim().toLowerCase();
  if (!term) return [];
  const found: CatalogMatch[] = [];
  for (const s of options) {
    const words = [s.name, s.description ?? '', s.category?.name ?? ''].join(' ').toLowerCase();
    if (words.includes(term))
      found.push({
        kind: 'service',
        name: s.name,
        category: s.category?.name ?? null,
        detail: s.packages.length ? `In ${s.packages.join(', ')}` : 'Service',
      });
  }
  const packages = new Map<string, AdvisoryServiceOption[]>();
  for (const s of options)
    for (const p of s.packages) packages.set(p, [...(packages.get(p) ?? []), s]);
  for (const [name, services] of packages)
    if (name.toLowerCase().includes(term))
      found.push({
        kind: 'package',
        name,
        category: services[0]?.category?.name ?? null,
        detail: `Package: ${services.map((s) => s.name).join(', ')}`,
      });
  const starts = (m: CatalogMatch) => (m.name.toLowerCase().startsWith(term) ? 0 : 1);
  return found
    .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name))
    .slice(0, limit);
}
