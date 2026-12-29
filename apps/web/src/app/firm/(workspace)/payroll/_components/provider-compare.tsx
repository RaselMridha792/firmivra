'use client';

import type { PayrollProviderComparison } from '@firmivra/types';
import { Badge, Button, Callout, Checkbox, type Column, Input, Table } from '@firmivra/ui';
import {
  ArrowsLeftRight,
  CheckCircle,
  Info,
  MinusCircle,
  PlusCircle,
  Scales,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { useFirmDay } from './firm-day';
import {
  CardHead,
  PAYROLL_ERRORS,
  card,
  dayText,
  money,
  periodText,
  stamp,
} from './payroll-shared';
import {
  comparisonSummary,
  FIGURE_LABEL,
  figureGap,
  type PayRange,
  rangeError,
  rangePresets,
} from './provider-compare-view';

type ComparedRun = PayrollProviderComparison['runs'][number];
type Total = PayrollProviderComparison['totals'][number];

/** Each result in words with its own icon, so it never rests on colour alone. */
const RESULT = {
  MATCH: { tone: 'success', icon: CheckCircle, label: () => 'Same on both' },
  DIFFERENT: { tone: 'warning', icon: Warning, label: () => 'Different figures' },
  ONLY_PROVIDER: { tone: 'danger', icon: PlusCircle, label: (p: string) => `Only in ${p}` },
  ONLY_FIRMIVRA: { tone: 'danger', icon: MinusCircle, label: () => 'Only in Firmivra' },
} as const;

/** "$250.00 more in QuickBooks Payroll"; a figure one side does not give has no amount. */
function Gap({ figure, provider }: { figure: Omit<Total, 'figure'>; provider: string }) {
  const { same, cents } = figureGap(figure);
  if (same) {
    return (
      <span className="inline-flex items-center gap-1 text-muted">
        <CheckCircle aria-hidden weight="fill" className="size-4 text-success" />
        {figure.firmivraCents === null ? 'Not given by either' : 'Same'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-warning">
      <Warning aria-hidden weight="fill" className="size-4 shrink-0" />
      {cents === null
        ? figure.firmivraCents === null
          ? 'No figure in Firmivra'
          : `No figure from ${provider}`
        : `${money(Math.abs(cents))} ${cents > 0 ? 'more' : 'less'} in ${provider}`}
    </span>
  );
}

/**
 * Payroll Review 3 F09/B02/B03, Compare with Provider: Firmivra's completed runs beside the
 * provider's own for the chosen pay dates, read from the provider when staff ask and saved nowhere.
 */
export function ProviderCompare({ id, provider }: { id: string; provider: string }) {
  const { today } = useFirmDay();
  const [chosen, setChosen] = useState<PayRange | null>(null);
  const [asked, setAsked] = useState(false);
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const compare = useApiMutation((range: PayRange) => api.payroll.compareWithProvider(id, range));
  const presets = today ? rangePresets(today) : [];
  const range = chosen ?? presets[0]?.range ?? { payFrom: '', payTo: '' };
  const problem = rangeError(range);
  const pick = (next: PayRange) => {
    setChosen(next);
    setAsked(false);
  };
  const result = compare.data;
  return (
    <section className={card} aria-label="Compare with Provider" data-testid="provider-compare">
      <CardHead icon={Scales} title="Compare with Provider" />
      <p className="mb-3 text-sm text-text">
        Puts Firmivra’s completed runs beside {provider}’s own, by pay date. For year-end, choose
        the whole year. The figures are read from {provider} when you ask, and nothing is saved or
        changed.
      </p>
      <form
        className="flex flex-col gap-3"
        aria-label="Pay dates to compare"
        onSubmit={(e) => {
          e.preventDefault();
          setAsked(true);
          if (!problem) compare.mutate(range);
        }}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick ranges">
          {presets.map((p) => {
            const on = p.range.payFrom === range.payFrom && p.range.payTo === range.payTo;
            return (
              <Button
                key={p.id}
                variant={on ? 'outline' : 'secondary'}
                aria-pressed={on}
                onClick={() => pick(p.range)}
              >
                {p.label}
              </Button>
            );
          })}
        </div>
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:max-w-xl">
          <Input
            label="First pay date"
            type="date"
            value={range.payFrom}
            onChange={(e) => pick({ ...range, payFrom: e.target.value })}
          />
          <Input
            label="Last pay date"
            type="date"
            value={range.payTo}
            {...(asked && problem ? { error: problem } : {})}
            onChange={(e) => pick({ ...range, payTo: e.target.value })}
          />
        </div>
        <div>
          <Button type="submit" disabled={compare.isPending} data-testid="run-comparison-button">
            <ArrowsLeftRight aria-hidden weight="bold" className="size-4" />
            {compare.isPending ? `Reading ${provider}…` : 'Compare'}
          </Button>
        </div>
      </form>
      {compare.isError ? (
        <p
          role="alert"
          className="mt-4 rounded-lg bg-danger-soft p-3 text-sm text-danger"
          data-testid="compare-error"
        >
          {errorMessage(compare.error, PAYROLL_ERRORS)} Nothing was compared.
        </p>
      ) : null}
      {result && !compare.isPending ? (
        <Compared
          result={result}
          onlyDifferences={onlyDifferences}
          onOnlyDifferences={setOnlyDifferences}
        />
      ) : null}
    </section>
  );
}

function Compared({
  result,
  onlyDifferences,
  onOnlyDifferences,
}: {
  result: PayrollProviderComparison;
  onlyDifferences: boolean;
  onOnlyDifferences: (on: boolean) => void;
}) {
  const { provider } = result;
  const summary = comparisonSummary(result);
  const matching = result.runs.filter((r) => r.result === 'MATCH').length;
  const canFilter = matching > 0 && matching < result.runs.length;
  const rows =
    canFilter && onlyDifferences ? result.runs.filter((r) => r.result !== 'MATCH') : result.runs;
  const totals: Column<Total>[] = [
    {
      id: 'figure',
      label: 'Figure',
      cell: (t) => <span className="font-semibold text-heading">{FIGURE_LABEL[t.figure]}</span>,
    },
    { id: 'firmivra', label: 'Firmivra', cell: (t) => money(t.firmivraCents) },
    { id: 'provider', label: provider, cell: (t) => money(t.providerCents) },
    { id: 'gap', label: 'Difference', cell: (t) => <Gap figure={t} provider={provider} /> },
  ];
  const runs: Column<ComparedRun>[] = [
    {
      id: 'period',
      label: 'Pay Period and Date',
      cell: (r) => (
        <span className="flex flex-col whitespace-nowrap">
          {r.runId ? (
            <Link
              href={`/payroll/runs/${r.runId}`}
              className="font-medium text-link hover:underline"
            >
              {periodText(r.periodStart, r.periodEnd)}
            </Link>
          ) : (
            <span className="text-heading">{periodText(r.periodStart, r.periodEnd)}</span>
          )}
          <span className="text-muted">Pay date {dayText(r.payDate)}</span>
        </span>
      ),
    },
    {
      id: 'result',
      label: 'Result',
      cell: (r) => (
        <span className="whitespace-nowrap" data-testid="compare-result">
          <Badge tone={RESULT[r.result].tone} icon={RESULT[r.result].icon}>
            {RESULT[r.result].label(provider)}
          </Badge>
        </span>
      ),
    },
    {
      id: 'what',
      label: 'What Differs',
      cell: (r) =>
        r.differences.length ? (
          <ul className="flex flex-col gap-2">
            {r.differences.map((d) => (
              <li key={d.figure}>
                <span className="block font-semibold text-heading">{FIGURE_LABEL[d.figure]}</span>
                <span className="block whitespace-nowrap text-text">
                  Firmivra {money(d.firmivraCents)} · {provider} {money(d.providerCents)}
                </span>
                <Gap figure={d} provider={provider} />
              </li>
            ))}
          </ul>
        ) : r.result === 'ONLY_PROVIDER' ? (
          'Not in Firmivra. Sync completed payroll to import it.'
        ) : r.result === 'ONLY_FIRMIVRA' ? (
          `${provider} has no approved payroll for this run.`
        ) : (
          <span className="text-muted">Nothing</span>
        ),
    },
  ];
  return (
    <div className="mt-4 flex min-w-0 flex-col gap-4" data-testid="compare-result-panel">
      <div role="status">
        <Callout
          size="compact"
          icon={
            summary.state === 'MATCH'
              ? CheckCircle
              : summary.state === 'NONE'
                ? Info
                : WarningCircle
          }
          surface={
            summary.state === 'MATCH' ? 'success' : summary.state === 'NONE' ? 'plain' : 'warning'
          }
          tone={summary.state === 'MATCH' ? 'green' : summary.state === 'NONE' ? 'blue' : 'amber'}
          title={summary.text}
        >
          <span>
            Pay dates {dayText(result.payFrom)} to {dayText(result.payTo)}. {provider} was checked
            at {stamp(result.checkedAt)}; a change made there later is not included.
          </span>
          {result.unreadable > 0 ? (
            <span data-testid="compare-unreadable">
              {result.unreadable === 1
                ? `1 payroll in ${provider} could not be read, so it is not in the totals or the list. Open it in ${provider} to check it.`
                : `${result.unreadable} payrolls in ${provider} could not be read, so they are not in the totals or the list. Open them in ${provider} to check them.`}
            </span>
          ) : null}
        </Callout>
      </div>
      {result.runs.length ? (
        <>
          <div className="min-w-0">
            <h3 className="mb-2 font-display text-base font-bold text-heading">Totals</h3>
            <div className="relative" data-testid="compare-totals">
              <Table
                rows={result.totals}
                columns={totals}
                rowKey={(t) => t.figure}
                caption={`Totals in Firmivra and ${provider}`}
                dense
                showPagination={false}
              />
            </div>
            <p className="mt-2 text-xs text-muted">
              A dash means a run on that side does not give the figure, so it has no total.
            </p>
          </div>
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-heading">Runs</h3>
              {canFilter ? (
                <Checkbox
                  label="Show only differences"
                  checked={onlyDifferences}
                  onChange={(e) => onOnlyDifferences(e.target.checked)}
                />
              ) : null}
            </div>
            <div className="relative" data-testid="compare-runs">
              <Table
                key={String(onlyDifferences)}
                rows={rows}
                columns={runs}
                // Two payrolls only the provider has may share a period and a pay date.
                rowKey={(r) => String(result.runs.indexOf(r))}
                caption={`Runs in Firmivra and ${provider}`}
                dense
                noun="runs"
                pageSize={10}
              />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
