'use client';

import {
  BOOKKEEPING_RECORDS_LIMIT,
  type BookkeepingRefundRow,
  type BookkeepingSettlementRow,
} from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { BK_ERRORS, BK_KEY, dayText, money } from './bookkeeping-shared';

// Bookkeeping Review 3 (Flow-N11): the Refund and Settlement reports open the records they are
// made of, read from the client's refunds and settlements for the report's days (the API's
// GET .../refunds and .../settlements), each with its status and the parts of its amount.

const words = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll('_', ' ');
const th = 'py-1 pr-2 text-left font-medium text-muted';
const td = 'py-1 pr-2 align-top';

export function ReportRecords({
  kind,
  bookkeepingClientId,
  period,
}: {
  kind: 'REFUND' | 'SETTLEMENT';
  bookkeepingClientId: string;
  period: { start: string; end: string };
}) {
  const range = { from: period.start, to: period.end };
  const records = useQuery<{
    items: (BookkeepingRefundRow | BookkeepingSettlementRow)[];
    more: boolean;
  }>({
    queryKey: [...BK_KEY, 'report-records', kind, bookkeepingClientId, range.from, range.to],
    queryFn: () =>
      kind === 'REFUND'
        ? api.bookkeeping.refunds(bookkeepingClientId, range)
        : api.bookkeeping.settlements(bookkeepingClientId, range),
  });
  const title = kind === 'REFUND' ? 'Refunds and chargebacks' : 'Settlements';
  return (
    <section data-testid="report-records" aria-label={`${title} in this report`}>
      <h3 className="mb-1 font-semibold text-heading">
        {title} ({dayText(period.start)} – {dayText(period.end)})
      </h3>
      {records.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(records.error, BK_ERRORS)}
        </p>
      ) : !records.data ? (
        <p className="text-sm text-muted">Loading the records…</p>
      ) : records.data.items.length === 0 ? (
        <p className="text-sm text-muted">No records in these days.</p>
      ) : (
        <>
          {/* Review 3 follow-up (Dec 17): the list stops at the limit, and says so. */}
          {records.data.more ? (
            <p role="status" className="mb-1 text-sm text-warning" data-testid="records-limited">
              Showing the first {BOOKKEEPING_RECORDS_LIMIT} records, newest first. Choose fewer days
              to see the rest.
            </p>
          ) : null}
          {kind === 'REFUND' ? (
            <RefundTable rows={records.data.items as BookkeepingRefundRow[]} />
          ) : (
            <SettlementTable rows={records.data.items as BookkeepingSettlementRow[]} />
          )}
        </>
      )}
    </section>
  );
}

function RefundTable({ rows }: { rows: BookkeepingRefundRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-divider">
            <th className={th}>Date</th>
            <th className={th}>Kind</th>
            <th className={th}>Reason</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-divider" data-testid="refund-record">
              <td className={td}>{dayText(r.refundDate)}</td>
              <td className={td}>
                {words(r.kind)}
                {r.processor ? <span className="text-muted"> · {r.processor}</span> : null}
              </td>
              <td className={`${td} wrap-anywhere`}>
                {r.reason ?? <span className="text-muted">None given</span>}
                {r.includeInReport ? null : (
                  <span className="block text-xs text-muted">Left out of reports</span>
                )}
              </td>
              <td className={td}>
                <Badge tone={r.status === 'COMPLETED' ? 'success' : 'warning'}>
                  {words(r.status)}
                </Badge>
                {r.disputeStatus ? (
                  <span className="block text-xs text-muted">Dispute {words(r.disputeStatus)}</span>
                ) : null}
              </td>
              <td className={`${td} text-right`}>{money(r.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettlementTable({ rows }: { rows: BookkeepingSettlementRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-divider">
            <th className={th}>Payout</th>
            <th className={th}>Processor</th>
            <th className={`${th} text-right`}>Gross</th>
            <th className={`${th} text-right`}>Fees</th>
            <th className={`${th} text-right`}>Net payout</th>
            <th className={th}>Deposit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className="border-b border-divider" data-testid="settlement-record">
              <td className={td}>
                {dayText(s.payoutDate)}
                <span className="block text-xs text-muted">
                  For {dayText(s.periodStart)} – {dayText(s.periodEnd)}
                </span>
              </td>
              <td className={td}>{s.processor}</td>
              <td className={`${td} text-right`}>{money(s.grossCents)}</td>
              <td className={`${td} text-right`}>{money(s.feesCents)}</td>
              <td className={`${td} text-right font-semibold`}>{money(s.netPayoutCents)}</td>
              <td className={td}>
                <Badge tone={s.status === 'MATCHED' ? 'success' : 'warning'}>
                  {words(s.status)}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
