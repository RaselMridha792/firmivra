'use client';

import { PLAN_DOC_LIMITS, PlanDocChart, type PlanDocChartKind } from '@firmivra/types';
import { Button, IconButton, Input, Modal, Select } from '@firmivra/ui';
import { Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { ErrorLine } from '../ba-dialogs';
import { ChartView } from './blocks';

const numberOf = (typed: string) => {
  const t = typed.replace(/[$,%\s]/g, '');
  return t === '' ? NaN : Number(t);
};
const field =
  'w-full min-w-24 rounded-control border border-border bg-surface px-2 py-1.5 text-sm text-text focus:border-action focus:outline-none focus:ring-2 focus:ring-action/25';

/** A chart's own figures, typed by the staff, with the chart drawn beside them. */
export function ChartDialog({
  chart,
  isNew,
  onSave,
  onClose,
}: {
  chart: PlanDocChart;
  isNew: boolean;
  onSave: (chart: PlanDocChart) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    kind: chart.kind,
    title: chart.title,
    format: chart.format,
    labels: chart.labels,
    series: chart.series.map((s) => ({ name: s.name, values: s.values.map(String) })),
  });
  const [error, setError] = useState<string>();
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const rows = form.kind === 'pie' ? PLAN_DOC_LIMITS.pieSlices : PLAN_DOC_LIMITS.chartLabels;
  const built = PlanDocChart.safeParse({
    ...chart,
    ...form,
    series: form.series.map((s) => ({ name: s.name, values: s.values.map(numberOf) })),
  });
  const badNumber = form.series.some((s) => s.values.some((v) => !Number.isFinite(numberOf(v))));

  return (
    <Modal
      open
      title={isNew ? 'Add a chart' : 'Edit the chart'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              if (badNumber) setError('Enter a number for every value.');
              else if (!built.success)
                setError(built.error.issues[0]?.message ?? 'Check the figures.');
              else onSave(built.data);
            }}
          >
            {isNew ? 'Add chart' : 'Save chart'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="chart-dialog">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Chart title"
            value={form.title}
            maxLength={PLAN_DOC_LIMITS.titleChars}
            onChange={(e) => set({ title: e.target.value })}
          />
          <Select
            label="Type"
            value={form.kind}
            onChange={(e) => set({ kind: e.target.value as PlanDocChartKind })}
            options={[
              { value: 'bar', label: 'Bars' },
              { value: 'line', label: 'Lines' },
              { value: 'pie', label: 'Pie' },
            ]}
          />
          <Select
            label="Values are"
            value={form.format}
            onChange={(e) => set({ format: e.target.value as PlanDocChart['format'] })}
            options={[
              { value: 'currency', label: 'Dollars' },
              { value: 'number', label: 'Numbers' },
              { value: 'percent', label: 'Percent' },
            ]}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th scope="col" className="text-left font-semibold text-heading">
                  Label
                </th>
                {form.series.map((s, i) => (
                  <th key={i} scope="col">
                    <span className="flex items-center gap-1">
                      <input
                        aria-label={`Name of series ${i + 1}`}
                        placeholder={`Series ${i + 1}`}
                        maxLength={60}
                        className={field}
                        value={s.name}
                        onChange={(e) =>
                          set({ series: form.series.with(i, { ...s, name: e.target.value }) })
                        }
                      />
                      {form.series.length > 1 ? (
                        <IconButton
                          icon={Trash}
                          label={`Remove series ${i + 1}`}
                          onClick={() => set({ series: form.series.toSpliced(i, 1) })}
                        />
                      ) : null}
                    </span>
                  </th>
                ))}
                <td />
              </tr>
            </thead>
            <tbody>
              {form.labels.map((label, r) => (
                <tr key={r}>
                  <td>
                    <input
                      aria-label={`Label ${r + 1}`}
                      placeholder="For example, Q1"
                      maxLength={60}
                      className={field}
                      value={label}
                      onChange={(e) => set({ labels: form.labels.with(r, e.target.value) })}
                    />
                  </td>
                  {form.series.map((s, i) => (
                    <td key={i}>
                      <input
                        aria-label={`Series ${i + 1}, value ${r + 1}`}
                        inputMode="decimal"
                        className={field}
                        value={s.values[r]}
                        onChange={(e) =>
                          set({
                            series: form.series.with(i, {
                              ...s,
                              values: s.values.with(r, e.target.value),
                            }),
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>
                    <IconButton
                      icon={Trash}
                      label={`Remove label ${r + 1}`}
                      disabled={form.labels.length <= 1}
                      onClick={() =>
                        set({
                          labels: form.labels.toSpliced(r, 1),
                          series: form.series.map((s) => ({
                            ...s,
                            values: s.values.toSpliced(r, 1),
                          })),
                        })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={form.labels.length >= rows}
            onClick={() =>
              set({
                labels: [...form.labels, ''],
                series: form.series.map((s) => ({ ...s, values: [...s.values, '0'] })),
              })
            }
          >
            <Plus aria-hidden className="size-4" /> Add label
          </Button>
          {form.kind !== 'pie' ? (
            <Button
              variant="secondary"
              disabled={form.series.length >= PLAN_DOC_LIMITS.chartSeries}
              onClick={() =>
                set({
                  series: [...form.series, { name: '', values: form.labels.map(() => '0') }],
                })
              }
            >
              <Plus aria-hidden className="size-4" /> Add series
            </Button>
          ) : null}
        </div>
        {built.success ? (
          <div className="rounded-lg border border-border p-3">
            <ChartView fit chart={built.data} />
          </div>
        ) : null}
        <ErrorLine text={error} />
      </div>
    </Modal>
  );
}
