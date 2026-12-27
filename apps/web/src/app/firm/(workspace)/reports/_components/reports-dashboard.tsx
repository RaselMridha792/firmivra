'use client';

import type { ReportCatalogItem, ReportInsight } from '@firmivra/types';
import { DonutChart, KpiCard, Select, Toast, Toggle } from '@firmivra/ui';
import {
  ArrowRight,
  BookmarkSimple,
  CalendarBlank,
  CaretRight,
  ChartBar,
  FileText,
  Lightbulb,
  UsersThree,
  CurrencyDollar,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { withOrigin } from '../../../../../lib/origin';
import { useApiQuery } from '../../../../../lib/query';
import { EditScheduleDialog } from './report-dialogs';
import { CustomRangeDialog } from './report-date-controls';
import { type DateState, datesFrom, withDates } from './report-dates';
import {
  CategoryTile,
  COMPARE,
  PRESETS,
  RP_ERRORS,
  RP_KEY,
  ringOf,
  card,
  dateTimeText,
  kpiMoney,
  kpiTrend,
  linkBtn,
  outlined,
  primary,
  quiet,
  rangeText,
} from './reports-shared';
import { ReportHelp } from './report-help';

const hrefOf = (i: ReportInsight, dates: DateState) =>
  i.target.kind === 'REPORT'
    ? withDates(`/reports/${i.target.reportKey}`, dates)
    : `/${i.target.module}`;

/** /reports: the dashboard: range, KPI cards, report categories, quick reports, recent, scheduled and insights. */
export function ReportsDashboard() {
  const qc = useQueryClient();
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  // RP-F01, F16 (Octavia, Oct 28): the range and comparison live in the address, travel to each
  // report opened from here and come back with Back; a Custom Range is one of the choices.
  const chosen = datesFrom(params) ?? { rule: 'ROLLING' as const, preset: 'this_year' };
  const compare = chosen.compare ?? 'SAME_PERIOD_LAST_YEAR';
  const dates: DateState = { ...chosen, compare };
  const preset = chosen.rule === 'ROLLING' ? chosen.preset : 'custom';
  // Each change keeps the other half as the address has it now, so two quick changes in a row
  // never undo each other while the first is on its way.
  const current = () => datesFrom(new URLSearchParams(window.location.search)) ?? chosen;
  const go = (next: DateState) => router.replace(withDates(pathname, next), { scroll: false });
  const setRange = (
    range: { rule: 'ROLLING'; preset: string } | { rule: 'FIXED'; from: string; to: string },
  ) => go({ ...range, compare: current().compare ?? compare });
  const setCompare = (c: string) => go({ ...current(), compare: c });
  const here = params.toString() ? `${pathname}?${params.toString()}` : pathname;
  /** A report opened from here: with the overview's dates, and Back to here. */
  const open = (href: string) => withOrigin(withDates(href, dates), here);
  const [custom, setCustom] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const q = useApiQuery([...RP_KEY, 'dashboard', JSON.stringify(dates)], () =>
    api.reports.dashboard({
      ...(chosen.rule === 'FIXED'
        ? { from: chosen.from, to: chosen.to }
        : { preset: preset as never }),
      compareTo: compare as never,
    }),
  );
  const d = q.data;
  const toggle = async (id: string, active: boolean) => {
    try {
      await (active ? api.reports.pauseSchedule(id) : api.reports.resumeSchedule(id));
      await qc.invalidateQueries({ queryKey: [...RP_KEY] });
    } catch (e) {
      setMessage({ text: errorMessage(e, RP_ERRORS), tone: 'error' });
    }
  };
  const kpiIcons = [UsersThree, UsersThree, CurrencyDollar, FileText];
  const compareLabel = d?.comparisonRange
    ? `vs. ${d.comparisonRange.label.toLowerCase()}`
    : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="reports-page">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <ChartBar weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 font-display text-3xl font-bold text-heading sm:text-4xl">
              Reports <ReportHelp area="metrics" />
            </h1>
            <p className="text-base text-muted">
              Gain insights, track performance, and make informed decisions.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Select
              label="Date range"
              hideLabel
              value={preset}
              onChange={(e) =>
                e.target.value === 'custom'
                  ? setCustom(true)
                  : setRange({ rule: 'ROLLING', preset: e.target.value })
              }
              options={[
                ...PRESETS.map((p) => ({ value: p.value, label: p.label })),
                {
                  value: 'custom',
                  label: chosen.rule === 'FIXED' ? rangeText(chosen) : 'Custom Range…',
                },
              ]}
            />
          </div>
          <div className="w-52">
            <Select
              label="Compare to"
              hideLabel
              value={compare}
              onChange={(e) => setCompare(e.target.value)}
              options={COMPARE.map((p) => ({ value: p.value, label: p.label }))}
            />
          </div>
          <span className="self-center">
            <ReportHelp area="dates" />
          </span>
          {/* IP-F24: the reports the firm saved, each opened from the list. */}
          <Link
            href="/reports/library?tab=saved"
            className={outlined}
            data-testid="saved-reports-link"
          >
            <BookmarkSimple aria-hidden weight="bold" className="size-4" /> Saved Reports
          </Link>
        </div>
      </header>
      {d ? (
        <p className="-mt-3 flex items-center gap-2 text-sm text-muted" data-testid="range">
          <CalendarBlank aria-hidden weight="fill" className="size-4 text-action" />{' '}
          {rangeText(d.range)}
          {d.stale ? ' · The numbers may be a little behind.' : ''}
        </p>
      ) : null}
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {q.isError ? (
        <p role="alert" className={quiet} data-testid="reports-error">
          Reports are not available right now. We could not load them. Try again in a moment.
        </p>
      ) : null}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <ul
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
            data-testid="reports-kpis"
          >
            {(d?.kpis ?? [null, null, null, null]).map((k, i) => (
              <li key={k?.key ?? i}>
                {(() => {
                  const kpi = (
                    <KpiCard
                      icon={kpiIcons[i] ?? ChartBar}
                      tone="blue"
                      value={k ? kpiMoney(k) : '—'}
                      label={k?.label ?? 'Loading'}
                      loading={q.isPending}
                      {...(k && kpiTrend(k)
                        ? { trend: kpiTrend(k)!, ...(compareLabel ? { note: compareLabel } : {}) }
                        : {})}
                    />
                  );
                  // RP-F08 (Octavia, Oct 28): each card opens its report, on the overview's
                  // range and comparison, and says what it counts; Total Clients reproduces its all-time roster (R02).
                  const isTotalClients = k?.key === 'total-clients' || k?.key === 'total_clients';
                  return k ? (
                    <Link
                      href={
                        isTotalClients
                          ? withOrigin(`/reports/${k.reportKey}?range=this_year`, here)
                          : open(`/reports/${k.reportKey}`)
                      }
                      aria-label={`${k.label}: open the report`}
                      className="block rounded-xl hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus"
                      data-testid="kpi-link"
                    >
                      {kpi}
                    </Link>
                  ) : (
                    kpi
                  );
                })()}
                {k?.definition ? (
                  <p className="mt-1 px-1 text-xs text-muted">{k.definition}</p>
                ) : null}
              </li>
            ))}
          </ul>
          <ul
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-3"
            data-testid="category-cards"
          >
            {(d?.categories ?? []).map((c) => {
              const isDisconnected = ['BOOKKEEPING', 'PAYROLL', 'COMMUNICATIONS'].includes(
                c.category,
              );
              return (
                <li key={c.category}>
                  <section className={`${card} flex h-full flex-col gap-2`} aria-label={c.label}>
                    <div className="flex items-start gap-3">
                      <CategoryTile category={c.category} />
                      <div className="min-w-0">
                        <h2 className="font-display text-lg font-bold text-heading">{c.label}</h2>
                        {c.headline && !isDisconnected ? (
                          <p className="text-sm text-muted">
                            {c.headline.label}:{' '}
                            <span className="font-semibold text-heading">
                              {kpiMoney(c.headline)}
                            </span>
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {isDisconnected ? (
                      <div
                        className="flex flex-col gap-1 py-1"
                        data-testid={`not-connected-${c.category.toLowerCase()}`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
                          <span className="size-2 rounded-full bg-border" /> Not Connected
                        </span>
                        <p className="text-xs text-muted">
                          {c.category === 'BOOKKEEPING'
                            ? 'Accounting software is not connected yet. Connect QuickBooks Online or Xero in Integrations.'
                            : c.category === 'PAYROLL'
                              ? 'Payroll provider is not connected yet. Connect Gusto or ADP in Integrations.'
                              : 'Messaging provider is not connected yet. Connect Twilio or SendGrid in Integrations.'}
                        </p>
                      </div>
                    ) : c.chart && c.allowed ? (
                      <DonutChart
                        size="sm"
                        legend
                        segments={ringOf(c.chart).segments}
                        centerValue={ringOf(c.chart).center}
                      />
                    ) : (
                      <p className={quiet}>
                        {c.allowed
                          ? 'No data in this range.'
                          : 'You do not have access to this report.'}
                      </p>
                    )}
                    {isDisconnected ? (
                      <div className="mt-auto flex flex-col gap-2">
                        <Link
                          href="/integrations"
                          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-border px-4 text-sm font-medium text-action hover:bg-canvas"
                        >
                          Connect in Integrations{' '}
                          <ArrowRight aria-hidden weight="bold" className="size-4" />
                        </Link>
                        <Link
                          href={open(`/reports/${c.reportKey}`)}
                          className="text-center text-xs font-medium text-muted hover:text-heading"
                        >
                          View Report Layout
                        </Link>
                      </div>
                    ) : c.allowed ? (
                      <Link
                        href={open(`/reports/${c.reportKey}`)}
                        className="mt-auto inline-flex min-h-10 items-center justify-center gap-2 rounded-control bg-info-soft px-4 text-sm font-medium text-action hover:bg-accent-soft"
                      >
                        View Report <ArrowRight aria-hidden weight="bold" className="size-4" />
                      </Link>
                    ) : null}
                    {/* Leads R2 18: the funnel and aging report (Reports > Leads). */}
                    {c.category === 'LEADS' ? (
                      <Link
                        href="/reports/leads"
                        data-testid="leads-funnel-link"
                        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-border px-4 text-sm font-medium text-action hover:bg-canvas"
                      >
                        Funnel &amp; Aging{' '}
                        <ArrowRight aria-hidden weight="bold" className="size-4" />
                      </Link>
                    ) : null}
                  </section>
                </li>
              );
            })}
          </ul>
        </div>
        <aside className="flex min-w-0 flex-col gap-4" aria-label="Report tools">
          <section className={card} aria-label="Generate a custom report" data-testid="custom-card">
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-info-soft text-info"
              >
                <FileText weight="fill" className="size-6" />
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-heading">
                  Generate a Custom Report
                </h2>
                <p className="text-xs text-muted">
                  Choose your data, date range, and filters to create a custom report.
                </p>
              </div>
            </div>
            <Link
              href="/reports/builder"
              aria-disabled={d ? !d.canCreate : false}
              className={`${primary} mt-3 w-full ${d && !d.canCreate ? 'pointer-events-none opacity-50' : ''}`}
            >
              Create Custom Report <ArrowRight aria-hidden weight="bold" className="size-4" />
            </Link>
          </section>
          <section className={card} aria-label="Quick reports" data-testid="quick-reports">
            <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
              Quick Reports <ReportHelp area="categories" />
            </h2>
            <ul>
              {(d?.quickReports ?? []).map((r: ReportCatalogItem) => (
                <li key={r.key}>
                  <Link
                    href={open(`/reports/${r.key}`)}
                    className="flex items-center gap-3 border-t border-divider py-2 text-sm font-medium text-heading first:border-t-0 hover:text-action"
                  >
                    <CategoryTile category={r.category} size="sm" />
                    {r.name}
                    <CaretRight aria-hidden weight="bold" className="ml-auto size-3 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
            {d && d.quickReports.length === 0 ? (
              <p className={quiet}>No quick reports yet.</p>
            ) : null}
          </section>
        </aside>
      </div>

      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-3">
        <section className={card} aria-label="Recent reports" data-testid="recent">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
              Recent Reports <ReportHelp area="library" />
            </h2>
            <Link href="/reports/library?tab=recent" className={linkBtn}>
              View All
            </Link>
          </div>
          {d && d.recent.length === 0 ? <p className={quiet}>No reports opened yet.</p> : null}
          <ul>
            {(d?.recent ?? []).map((r) => (
              <li
                key={r.runId}
                className="flex items-center gap-3 border-t border-divider py-2 first:border-t-0"
              >
                <CategoryTile category={r.category} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-heading">{r.name}</span>
                  <span className="block text-xs text-muted">
                    Generated on {dateTimeText(r.at)}
                  </span>
                </span>
                <Link
                  href={withOrigin(
                    r.savedReportId
                      ? `/reports/${r.savedReportId}`
                      : `/reports/${r.systemKey ?? ''}`,
                    here,
                  )}
                  className="rounded-control bg-info-soft px-3 py-1 text-xs font-medium text-action"
                >
                  View
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className={card} aria-label="Scheduled reports" data-testid="scheduled">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
              Scheduled Reports <ReportHelp area="schedules" />
            </h2>
            <Link href="/reports/library?tab=scheduled" className={linkBtn}>
              View All
            </Link>
          </div>
          {d && d.scheduled.length === 0 ? (
            <p className={quiet}>No reports are scheduled.</p>
          ) : null}
          <ul>
            {(d?.scheduled ?? []).map((s) => (
              <li
                key={s.id}
                className="flex items-center gap-3 border-t border-divider py-2 first:border-t-0"
              >
                <CategoryTile category={s.category} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-heading">{s.name}</span>
                  <span className="block text-xs text-muted">{s.description}</span>
                </span>
                {d?.canCreate ? (
                  <button
                    type="button"
                    aria-label={`Edit ${s.name}`}
                    className={linkBtn}
                    onClick={() => setEditing(s.id)}
                  >
                    Edit
                  </button>
                ) : null}
                <span className="flex items-center gap-2 text-xs font-medium text-success">
                  <Toggle
                    label={`${s.name} ${s.active ? 'on' : 'off'}`}
                    checked={s.active}
                    onChange={() => void toggle(s.id, s.active)}
                  />
                  {s.active ? 'On' : 'Off'}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className={card} aria-label="Insights and opportunities" data-testid="insights">
          <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
            <Lightbulb aria-hidden weight="fill" className="size-5 text-action" /> Insights &amp;
            Opportunities <ReportHelp area="insights" />
          </h2>
          {d && d.insights.length === 0 ? (
            <p className={quiet}>There are no insights for this range yet.</p>
          ) : null}
          <ul>
            {(d?.insights ?? []).map((i) => (
              <li key={i.key}>
                <Link
                  href={
                    i.target.kind === 'REPORT'
                      ? withOrigin(hrefOf(i, dates), here)
                      : hrefOf(i, dates)
                  }
                  className="flex items-start gap-3 border-t border-divider py-2 text-sm text-heading first:border-t-0 hover:text-action"
                >
                  <span className="min-w-0 flex-1">{i.message}</span>
                  <CaretRight
                    aria-hidden
                    weight="bold"
                    className="mt-1 size-3 shrink-0 text-muted"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {editing ? (
        <EditScheduleDialog
          id={editing}
          onClose={() => setEditing(undefined)}
          onNotice={(text, tone) => setMessage({ text, tone })}
        />
      ) : null}
      {custom ? (
        <CustomRangeDialog
          initial={chosen.rule === 'FIXED' ? chosen : undefined}
          onClose={() => setCustom(false)}
          onApply={(range) => {
            setCustom(false);
            setRange({ rule: 'FIXED', ...range });
          }}
        />
      ) : null}
    </div>
  );
}
