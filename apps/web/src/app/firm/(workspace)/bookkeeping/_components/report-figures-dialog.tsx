'use client';

import type {
  BookkeepingFigureSource,
  BookkeepingReportFigures,
  BookkeepingReportRow,
} from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { BK_ERRORS, BK_KEY, dayText, money, useFirmDateTime } from './bookkeeping-shared';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import { FigureChangeList } from './report-changes-list';
import { ReportRecords } from './report-records';
import { sourceHref } from './report-source';

// BK-RPT (Octavia's Oct 25 Bookkeeping review): a report's figures from the client's ledger,
// statements, refunds, settlements and close for its period, previewed before anything is stored;
// Generate Version keeps them as a numbered version that never changes (a later one is generated
// instead); each version downloads as CSV. A Balance Sheet or Cash Flow waits for each reconciled
// account's statement, and the figures say what they rest on.

/** The line under the figures: the report's headline totals. */
function headline(f: BookkeepingReportFigures): string {
  const t = (k: string) => f.totals[k] ?? 0;
  switch (f.type) {
    case 'PROFIT_LOSS':
      return `Net income ${money(t('netIncomeCents'))}`;
    case 'TRIAL_BALANCE':
    case 'GENERAL_LEDGER':
      return `Debits ${money(t('debitsCents'))} · Credits ${money(t('creditsCents'))}`;
    case 'BALANCE_SHEET':
      return `Assets ${money(t('assetsCents'))} · Liabilities ${money(t('liabilitiesCents'))} · Net assets ${money(t('netAssetsCents'))}`;
    case 'CASH_FLOW':
      return `Beginning cash ${money(t('beginningCashCents'))} · Net change ${money(t('netChangeCents'))} · Ending cash ${money(t('endingCashCents'))}`;
    case 'RECONCILIATION':
      return `${t('approvedCount')} of ${t('accountsCount')} approved · ${t('openCount')} open · difference ${money(t('differenceCents'))}`;
    case 'REFUND':
      return `Refunds issued ${money(t('refundsIssuedCents'))} · Refunds received ${money(t('refundsReceivedCents'))} · Chargebacks ${money(t('chargebacksCents'))} · ${t('pendingCount')} pending`;
    case 'SETTLEMENT':
      return `Gross ${money(t('grossCents'))} · Fees ${money(t('feesCents'))} · Net payouts ${money(t('netPayoutCents'))} · ${t('unmatchedCount')} not matched to a deposit`;
    case 'MISSING_DOCUMENTS':
      return `${t('receiptsMissing')} receipts (${money(t('amountWithoutReceiptCents'))}) · ${t('statementsMissing')} statements missing`;
    case 'BOOKKEEPING_STATUS':
      return `${t('closeStepsDone')} of ${t('closeStepsDone') + t('closeStepsOpen')} close steps done`;
    case 'QUARTERLY_REVIEW':
    case 'YEAR_TO_DATE_SUMMARY':
      return `Net income ${money(t('netIncomeCents'))} · ${t('months')} months · ${t('uncategorized')} uncategorized`;
    default:
      return `${f.lineCount} lines · net ${money(t('netCents'))}`;
  }
}

/** Review 2 (RP03): what an empty report means, by what it reads. */
function noData(f: BookkeepingReportFigures): string {
  if (f.type === 'REFUND')
    return 'No refunds or chargebacks are recorded for this period, so there are no totals. This is not a verified zero.';
  if (f.type === 'SETTLEMENT')
    return 'No processor settlements are recorded for this period, so there are no totals. This is not a verified zero.';
  return "Nothing is recorded in this client's ledger for this period, so there are no totals. This is not a verified zero.";
}

/** Review 2 (RP01, RP03): where the figures come from, in words. */
function sourceText(f: BookkeepingReportFigures): string {
  if (f.source === 'MANUAL')
    return 'Source: income and expenses entered in Firmivra for the period (the ledger is not added in)';
  if (f.type === 'REFUND') return "Source: this client's refund and chargeback records";
  if (f.type === 'SETTLEMENT') return "Source: this client's processor settlements";
  return "Source: this client's Firmivra ledger (synced or entered transactions)";
}

/** Review 3 (RP01): the accounting basis in words. */
function basisText(basis: 'CASH' | 'ACCRUAL' | null | undefined): string {
  if (basis === 'ACCRUAL') return 'Accrual basis';
  return 'Cash basis';
}

export function Figures({
  f,
  clientName,
  basis,
  linkOf,
}: {
  f: BookkeepingReportFigures;
  clientName: string;
  basis: 'CASH' | 'ACCRUAL' | null | undefined;
  /** Review 3 (Flow-N11): where a row's source lines open, when it has one filter. */
  linkOf?: (source: BookkeepingFigureSource) => string;
}) {
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="report-figures">
      {f.basisNote ? <p className="rounded-lg bg-info-soft p-2 text-info">{f.basisNote}</p> : null}
      {f.notes.length ? (
        <ul
          className="flex flex-col gap-1 rounded-lg bg-warning-soft p-2 text-warning"
          data-testid="figures-notes"
        >
          {f.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {f.sections.map((s) => (
        <section key={s.title}>
          <h3 className="mb-1 font-semibold text-heading">{s.title}</h3>
          {s.rows.length === 0 ? (
            <p className="text-muted">Nothing in this period.</p>
          ) : (
            <table className="w-full text-left">
              <tbody>
                {s.rows.map((r) => (
                  <tr key={r.label} className="border-b border-divider">
                    <td className="py-1 pr-2 text-heading">
                      {r.source && linkOf ? (
                        // A full load: the workspace reads its tab and filters from the address.
                        <a
                          href={linkOf(r.source)}
                          className="text-link underline"
                          data-testid="figure-source"
                          title={`Open the transactions behind ${r.label}`}
                        >
                          {r.label}
                        </a>
                      ) : (
                        r.label
                      )}
                    </td>
                    {r.debitCents !== undefined ? (
                      <>
                        <td className="py-1 pr-2 text-right">{money(r.debitCents)}</td>
                        <td className="py-1 text-right">{money(r.creditCents ?? 0)}</td>
                      </>
                    ) : (
                      <td className="py-1 text-right">
                        {r.amountCents !== undefined ? money(r.amountCents) : ''}
                        {r.amountCents !== undefined && r.count !== undefined ? ' · ' : ''}
                        {r.count !== undefined ? r.count : ''}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
      {/* Review 2 (RP03): nothing recorded is not a set of verified zero totals. */}
      {f.lineCount === 0 && f.type !== 'BOOKKEEPING_STATUS' && f.type !== 'MISSING_DOCUMENTS' ? (
        <p className="rounded-lg bg-canvas p-2 text-text" data-testid="report-no-data">
          {noData(f)}
        </p>
      ) : (
        <p className="font-semibold text-heading" data-testid="report-totals">
          {headline(f)}
        </p>
      )}
      <p className="text-xs text-muted" data-testid="report-source">
        Client: {clientName} · {sourceText(f)} · {basisText(basis)}
      </p>
    </div>
  );
}

export function ReportFiguresDialog({
  row,
  onClose,
}: {
  row: BookkeepingReportRow;
  onClose: () => void;
}) {
  // C05: version times in the firm's time zone.
  const at = useFirmDateTime();
  const timeZone = useFirmTimeZone();
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: [...BK_KEY, 'report-preview', row.id],
    queryFn: () => api.bookkeeping.reportPreview(row.id),
  });
  const versions = useQuery({
    queryKey: [...BK_KEY, 'report-versions', row.id],
    queryFn: () => api.bookkeeping.reportVersions(row.id),
  });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.bookkeeping.generateReport(row.id);
      await qc.invalidateQueries({ queryKey: [...BK_KEY] });
    } catch (e) {
      setError(errorMessage(e, BK_ERRORS));
    } finally {
      setBusy(false);
    }
  };
  const p = preview.data;
  // Flow-N11 Refresh: work the figures out again (after a source line is corrected) and say what
  // differs from the latest version before a new one is generated.
  const latest = versions.data?.items[0];
  const refresh = () => {
    setError(undefined);
    void preview.refetch();
    void versions.refetch();
  };
  return (
    <Modal
      open
      title={`${row.name}: Figures & Versions`}
      subtitle={
        p?.period
          ? `${row.client.displayName} · ${dayText(p.period.start)} – ${dayText(p.period.end)}`
          : `${row.client.displayName} · ${row.periodLabel}`
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
          <Button
            disabled={busy || !p?.supported || p.missingStatements.length > 0}
            onClick={() => void generate()}
          >
            Generate Version
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="figures-dialog">
        {preview.isPending ? (
          <p className="text-sm text-muted">Working out the figures…</p>
        ) : p && !p.supported ? (
          <p className="text-sm text-text" data-testid="figures-reason">
            {p.reason}
          </p>
        ) : p?.figures ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted">
                Preview: not stored until you generate a version.
              </p>
              <Button
                variant="secondary"
                disabled={preview.isFetching}
                onClick={refresh}
                data-testid="refresh-figures"
              >
                {preview.isFetching ? 'Refreshing…' : 'Refresh figures'}
              </Button>
            </div>
            {p.missingStatements.length ? (
              <p className="text-sm text-text" data-testid="figures-waiting">
                Generate Version waits for the period&apos;s statement of{' '}
                {p.missingStatements.join(', ')}: balances come from statements, never estimates.
              </p>
            ) : null}
            <Figures
              f={p.figures}
              clientName={row.client.displayName}
              basis={row.basis ?? undefined}
              {...(p.period
                ? {
                    linkOf: (s: BookkeepingFigureSource) =>
                      sourceHref(row.bookkeepingClientId, s, p.period!),
                  }
                : {})}
            />
            {p.period && (p.figures.type === 'REFUND' || p.figures.type === 'SETTLEMENT') ? (
              <ReportRecords
                kind={p.figures.type}
                bookkeepingClientId={row.bookkeepingClientId}
                period={p.period}
              />
            ) : null}
            {latest ? (
              <section aria-label={`Changes since Version ${latest.version}`}>
                <h3 className="mb-1 text-sm font-semibold text-heading">
                  Changes since Version {latest.version}
                </h3>
                <FigureChangeList
                  before={latest.figures}
                  after={p.figures}
                  empty={`No changes since Version ${latest.version}: generating would store the same figures.`}
                  testId="changes-since-latest"
                />
              </section>
            ) : null}
          </>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <section>
          <h3 className="mb-1 text-sm font-semibold text-heading">Versions</h3>
          {(versions.data?.items ?? []).length === 0 ? (
            <p className="text-sm text-muted">None generated yet.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm" data-testid="report-versions">
              {versions.data!.items.map((v, i, all) => (
                <li key={v.version} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-heading">
                    Version {v.version} · {at(v.generatedAt)}
                    {v.generatedBy ? ` · ${v.generatedBy}` : ''}
                    {v.sentAt
                      ? ` · Sent ${new Date(v.sentAt).toLocaleDateString('en-US', { timeZone })}`
                      : ''}
                  </span>
                  <a
                    href={`/api/v1/business/bookkeeping/reports/${row.id}/versions/${v.version}/csv`}
                    className="font-medium text-link underline"
                    download
                  >
                    Download CSV
                  </a>
                  <a
                    href={`/api/v1/business/bookkeeping/reports/${row.id}/versions/${v.version}/xlsx`}
                    className="font-medium text-link underline ml-2"
                    download
                  >
                    Download Excel
                  </a>
                  <a
                    href={`/api/v1/business/bookkeeping/reports/${row.id}/versions/${v.version}/pdf`}
                    className="font-medium text-link underline ml-2"
                    download
                  >
                    Download PDF
                  </a>
                  {all[i + 1] ? (
                    <details className="w-full" data-testid="version-changes">
                      <summary className="cursor-pointer text-link">
                        What changed from Version {all[i + 1]!.version}
                      </summary>
                      <FigureChangeList
                        before={all[i + 1]!.figures}
                        after={v.figures}
                        empty={`Same figures as Version ${all[i + 1]!.version}.`}
                        testId={`changes-version-${v.version}`}
                      />
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
