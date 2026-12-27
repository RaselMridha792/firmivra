import type { MyInvoiceDetail } from '@firmivra/types';
import { money } from '../../../(tabs)/invoices/_components/invoice-parts';

// One invoice's lines and totals: the portal's View, and an invoice email's link (R10).

/** The lines: cards on a phone, a table from there up. */
export function InvoiceLines({
  invoice: i,
}: {
  invoice: Pick<MyInvoiceDetail, 'lines' | 'currency'>;
}) {
  const m = (cents: number) => money(cents, i.currency);
  return (
    <>
      <ul className="grid gap-3 md:hidden" aria-label="Invoice lines">
        {i.lines.map((l) => (
          <li key={l.id} className="rounded-lg border border-border p-3">
            <p className="break-words text-sm font-semibold text-heading">{l.description}</p>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-muted">Qty</dt>
                <dd className="text-heading">{l.quantity}</dd>
              </div>
              <div>
                <dt className="text-muted">Price</dt>
                <dd className="text-heading">{m(l.unitAmountCents)}</dd>
              </div>
              <div>
                <dt className="text-muted">Amount</dt>
                <dd className="text-heading">{m(l.amountCents)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden min-w-0 overflow-x-auto md:block">
        <table className="w-full min-w-[32rem] text-sm">
          <caption className="sr-only">Invoice lines</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th className="py-2">Description</th>
              <th className="py-2 text-right">Qty</th>
              <th className="py-2 text-right">Price</th>
              <th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {i.lines.map((l) => (
              <tr key={l.id} className="border-b border-border">
                <td className="py-2 text-heading">{l.description}</td>
                <td className="py-2 text-right">{l.quantity}</td>
                <td className="py-2 text-right">{m(l.unitAmountCents)}</td>
                <td className="py-2 text-right">{m(l.amountCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Amounts = Pick<
  MyInvoiceDetail,
  | 'currency'
  | 'subtotalCents'
  | 'discountCents'
  | 'discountReason'
  | 'tax'
  | 'totalCents'
  | 'amountPaidCents'
  | 'refundedCents'
  | 'balanceDueCents'
>;

/** Subtotal to balance due, with the discount's reason. */
export function InvoiceTotals({ invoice: i }: { invoice: Amounts }) {
  const m = (cents: number) => money(cents, i.currency);
  const totals: [string, number][] = [
    ['Subtotal', i.subtotalCents],
    ...(i.discountCents > 0 ? [['Discount', -i.discountCents] as [string, number]] : []),
    ...(i.tax ? [[`Tax (${i.tax.rateBps / 100}%)`, i.tax.cents] as [string, number]] : []),
    ['Total', i.totalCents],
    ['Paid', i.amountPaidCents],
    ...(i.refundedCents > 0 ? [['Refunded', i.refundedCents] as [string, number]] : []),
    ['Balance due', i.balanceDueCents],
  ];
  return (
    <dl className="ml-auto grid w-full max-w-xs gap-1 text-sm">
      {totals.flatMap(([label, cents]) => [
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-muted">{label}</dt>
          <dd className="font-semibold text-heading">{m(cents)}</dd>
        </div>,
        ...(label === 'Discount' && i.discountCents > 0 && i.discountReason
          ? [
              <div key={`${label}-reason`} className="grid gap-0.5 text-right text-xs text-muted">
                <dt className="sr-only">Discount reason</dt>
                <dd data-testid="discount-reason" className="whitespace-pre-line break-words">
                  <span className="font-semibold">Reason: </span>
                  {i.discountReason}
                </dd>
              </div>,
            ]
          : []),
      ])}
    </dl>
  );
}
