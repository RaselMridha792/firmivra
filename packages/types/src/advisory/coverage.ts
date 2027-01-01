import {
  ADVISORY_FOCUS_CATEGORIES,
  ADVISORY_OFFERINGS,
  type AdvisoryCoverage,
  type AdvisoryCoverageState,
  coverageKey,
} from './schemas.js';

/** One of the firm's Services & Pricing categories. */
export interface CoverageCategory {
  id: string;
  name: string;
  archived: boolean;
}

/** One of the firm's services, of any kind (their names are unique in a firm). */
export interface CoverageService {
  id: string;
  name: string;
  active: boolean;
  /** Its category, when it has one. */
  categoryId: string | null;
}

/** A live record wins over an archived one with the same name. */
const pick = <T>(rows: T[], live: (row: T) => boolean): T | undefined => rows.find(live) ?? rows[0];

const byKey = <T extends { name: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = coverageKey(row.name);
    map.set(key, [...(map.get(key) ?? []), row]);
  }
  return map;
};

/**
 * BA-09: the nine focus categories and fourteen offerings against the firm's Services & Pricing
 * (names compared with `coverageKey`). Pure: the API and the web mock both use it.
 */
export function coverageOf(
  categories: readonly CoverageCategory[],
  services: readonly CoverageService[],
  canManage: boolean,
): AdvisoryCoverage {
  const cats = byKey(categories);
  const svcs = byKey(services);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const activeIn = (categoryId: string) =>
    services.filter((s) => s.active && s.categoryId === categoryId).length;

  const categoryRows = ADVISORY_FOCUS_CATEGORIES.map((name) => {
    const found = pick(cats.get(coverageKey(name)) ?? [], (c) => !c.archived);
    const state: AdvisoryCoverageState = !found
      ? 'MISSING'
      : found.archived
        ? 'INACTIVE'
        : 'ACTIVE';
    return {
      name: found?.name ?? name,
      state,
      categoryId: found?.id ?? null,
      services: found ? activeIn(found.id) : 0,
    };
  });

  const offeringRows = ADVISORY_OFFERINGS.map((o) => {
    const found = pick(svcs.get(coverageKey(o.name)) ?? [], (s) => s.active);
    const state: AdvisoryCoverageState = !found ? 'MISSING' : found.active ? 'ACTIVE' : 'INACTIVE';
    const category = found?.categoryId ? catById.get(found.categoryId) : undefined;
    return {
      name: found?.name ?? o.name,
      focus: o.focus,
      state,
      serviceId: found?.id ?? null,
      category: category && !category.archived ? category.name : null,
    };
  });

  const missing = [...categoryRows, ...offeringRows].filter((r) => r.state === 'MISSING').length;
  return { categories: categoryRows, offerings: offeringRows, missing, canManage };
}
