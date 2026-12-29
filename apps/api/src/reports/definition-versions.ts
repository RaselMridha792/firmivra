import { isDeepStrictEqual } from 'node:util';
import type { Prisma, TxClient } from '@firmivra/db';
import type { DefinitionRow } from './reports.common.js';

// Reports Review 3 row 14: a saved report's definition, kept each time it changes. Versions are
// only ever added; schedules and sharing are not part of one.

type Current = DefinitionRow & { name: string; description: string | null; updatedAt: Date };

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** The definition columns by their Prisma names, dates as YYYY-MM-DD (as the migration wrote). */
export function versionBody(r: DefinitionRow & { description: string | null }) {
  return {
    category: r.category,
    dataSource: r.dataSource,
    description: r.description,
    columns: r.columns,
    filters: r.filters,
    groupBy: r.groupBy,
    sortBy: r.sortBy,
    sortDescending: r.sortDescending,
    showTotals: r.showTotals,
    showLegend: r.showLegend,
    showPercentage: r.showPercentage,
    includeComparison: r.includeComparison,
    compareTo: r.compareTo,
    dateRule: r.dateRule,
    datePreset: r.datePreset,
    dateFrom: day(r.dateFrom),
    dateTo: day(r.dateTo),
    chartType: r.chartType,
    showDataLabels: r.showDataLabels,
    includeTaxRevenue: r.includeTaxRevenue,
  };
}
type Body = ReturnType<typeof versionBody>;

/** A kept version as a report's columns again. The description is not part of the definition. */
export function rowOfVersion(json: Prisma.JsonValue): DefinitionRow {
  const { description: _description, ...b } = json as unknown as Body;
  void _description;
  const at = (d: string | null) => (d ? new Date(`${d}T00:00:00.000Z`) : null);
  return { ...b, dateFrom: at(b.dateFrom), dateTo: at(b.dateTo) } as DefinitionRow;
}

/** Whether a kept version holds this definition (a new description alone is no new definition). */
export function sameDefinition(json: Prisma.JsonValue, r: DefinitionRow): boolean {
  const plain = (row: DefinitionRow) =>
    JSON.parse(JSON.stringify(versionBody({ ...row, description: null }))) as unknown;
  return isDeepStrictEqual(plain(rowOfVersion(json)), plain(r));
}

/**
 * Adds a version when the definition changed, inside the change's own transaction (the report's
 * row is locked, so the numbers follow each other). `before` is null for a new report. A
 * definition that was saved without a version (by an older release during a deploy) is kept first,
 * with nobody's name, so a change never loses it.
 */
export async function recordVersion(
  tx: TxClient,
  ids: { businessId: string; definitionId: string; userId: string },
  before: Current | null,
  after: Current,
  restoredFromVersion?: number,
): Promise<void> {
  const { businessId, definitionId, userId } = ids;
  if (before && sameDefinition(versionBody(before) as unknown as Prisma.JsonValue, after)) return;
  const latest = await tx.reportDefinitionVersion.findFirst({
    where: { businessId, definitionId },
    orderBy: { version: 'desc' },
    select: { version: true, definition: true },
  });
  let version = latest?.version ?? 0;
  const one = (r: Current) => ({
    businessId,
    definitionId,
    version: (version += 1),
    name: r.name,
    definition: versionBody(r) as unknown as Prisma.InputJsonValue,
  });
  await tx.reportDefinitionVersion.createMany({
    data: [
      ...(before && (!latest || !sameDefinition(latest.definition, before))
        ? [{ ...one(before), createdAt: before.updatedAt }]
        : []),
      {
        ...one(after),
        savedByUserId: userId,
        ...(restoredFromVersion ? { restoredFromVersion } : {}),
      },
    ],
  });
}
