import type {
  ReportDataSource,
  ReportDefinitionView,
  ReportFilterCondition,
} from '@firmivra/types';
import { CHART_CHOICES } from './chart-display';
import { OPS } from './filter-rules';
import { COMPARE, PRESETS, formatCell, rangeText } from './report-words';

// Reports Review 3 row 14: what restoring an earlier version would change, in the builder's words.

export interface VersionChange {
  label: string;
  /** As the report is now. */
  now: string;
  /** As the version has it. */
  then: string;
}

type Sources = readonly Pick<ReportDataSource, 'key' | 'label' | 'fields'>[];

/** One definition as the lines a reader compares, each in words. */
function lines(d: ReportDefinitionView, sources: Sources): [string, string][] {
  const source = sources.find((s) => s.key === d.dataSource);
  const field = (key: string) => source?.fields.find((f) => f.key === key);
  // A field the source no longer has keeps its key: it is still a difference to see.
  const label = (key: string) => field(key)?.label ?? key;
  const value = (key: string, v: unknown): string => {
    if (v === undefined || v === null) return '';
    if (Array.isArray(v)) return v.map((x) => value(key, x)).join(', ');
    const f = field(key);
    const option = f?.options?.find((o) => o.value === v);
    if (option) return option.label;
    const preset = PRESETS.find((p) => p.value === v);
    if (preset) return preset.label;
    return typeof v === 'object'
      ? Object.values(v)
          .map((x) => value(key, x))
          .join(' to ')
      : formatCell(v as string | number | boolean, f?.type ?? 'TEXT');
  };
  const condition = (c: ReportFilterCondition) => {
    const op = Object.values(OPS)
      .flat()
      .find((o) => o.value === c.op);
    return `${label(c.field)} ${op?.label.toLowerCase() ?? c.op} ${value(c.field, c.value)}`.trim();
  };
  const all = (logic: 'AND' | 'OR', parts: string[]) =>
    parts.join(logic === 'AND' ? ' and ' : ' or ');
  const filters = all(d.filters.logic, [
    ...d.filters.conditions.map(condition),
    ...d.filters.groups.map((g) => `(${all(g.logic, g.conditions.map(condition))})`),
  ]);
  const onOff = (on: boolean) => (on ? 'On' : 'Off');
  return [
    ['Data', source?.label ?? d.dataSource],
    ['Columns', d.columns.map(label).join(', ')],
    ['Filters', filters || 'None'],
    [
      'Dates',
      d.date.rule === 'FIXED'
        ? rangeText(d.date)
        : (PRESETS.find((p) => d.date.rule === 'ROLLING' && p.value === d.date.preset)?.label ??
          'Custom'),
    ],
    ['Compare to', COMPARE.find((c) => c.value === d.compareTo)?.label ?? d.compareTo],
    ['Group by', d.groupBy ? label(d.groupBy) : 'No grouping'],
    [
      'Sort by',
      d.sortBy ? `${label(d.sortBy)}, ${d.sortDescending ? 'descending' : 'ascending'}` : 'Default',
    ],
    ['Chart', CHART_CHOICES.find((c) => c.value === d.chartType)?.label ?? d.chartType],
    ['Totals', onOff(d.showTotals)],
    ['Percentages', onOff(d.showPercentage)],
    ['Data labels', onOff(d.showDataLabels)],
    ['Legend', onOff(d.showLegend)],
    ['Tax in revenue', onOff(d.includeTaxRevenue)],
  ];
}

/** Only what differs, in the builder's order; empty when the two are the same. */
export function versionChanges(
  current: ReportDefinitionView,
  version: ReportDefinitionView,
  sources: Sources,
): VersionChange[] {
  const then = lines(version, sources);
  return lines(current, sources).flatMap(([label, now], i) =>
    now === then[i]![1] ? [] : [{ label, now, then: then[i]![1] }],
  );
}
