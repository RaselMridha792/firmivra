'use client';

import { type Invoice, INVOICE_ERRORS, paymentTermLabel } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { portalAuth } from '../../../../../lib/auth';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';
import { dayText, INV_KEY, money } from './inv-shared';

/**
 * Invoices Review 3 R04: the invoice's own PDF (the client-facing copy: the logo, the lines in
 * full, the amounts and the note to the client), saved under its number. It is the file only: it
 * carries no payment link, and Copy Payment Link stays its own action.
 */
export async function downloadInvoicePdf(invoice: Pick<Invoice, 'id' | 'number'>) {
  const link = await api.invoices.pdf(invoice.id);
  const save = document.createElement('a');
  save.href = link.url;
  save.download = `${invoice.number}.pdf`;
  save.rel = 'noopener';
  save.click();
}

/**
 * Invoices Review 2 I-N08: Preview on an existing invoice opens here, on screen: what the client is
 * billed (the lines, the totals and the note), read from the invoice itself. Download PDF saves
 * that same copy as a file. Nothing changes and nothing is sent.
 */
export function InvoicePreviewDialog({
  invoiceId,
  onClose,
}: {
  invoiceId: string;
  onClose: () => void;
}) {
  const q = useApiQuery([...INV_KEY, 'one', invoiceId], () => api.invoices.get(invoiceId));
  const zone = useFirmZone();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const invoice = q.data;
  const download = async (i: Invoice) => {
    setSaving(true);
    setFailure('');
    try {
      await downloadInvoicePdf(i);
    } catch (e) {
      setFailure(errorMessage(e, INVOICE_ERRORS));
    }
    setSaving(false);
  };
  return (
    <Modal
      open
      title="Invoice preview"
      subtitle="What your client sees. Nothing is changed or sent."
      onClose={onClose}
      footer={
        invoice ? (
          <Button variant="secondary" disabled={saving} onClick={() => void download(invoice)}>
            {saving ? 'Preparing PDF…' : 'Download PDF'}
          </Button>
        ) : undefined
      }
    >
      {invoice ? (
        <>
          <InvoiceDocument document={documentOf(invoice, zone)} />
          {failure ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {failure}
            </p>
          ) : null}
        </>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-danger">
          This invoice can&apos;t be shown right now.
        </p>
      ) : (
        <p className="text-sm text-muted">Loading the invoice…</p>
      )}
    </Modal>
  );
}

/**
 * Invoices Review 3 R04: everything the client-facing invoice prints, whichever screen draws it:
 * Create Invoice's preview (from the form) and a saved invoice's preview (from the invoice), with
 * the same parts in the same order as the client's portal page and the PDF. The firm's internal
 * note has no place in it.
 */
export interface InvoiceDocumentModel {
  /**
   * Who the invoice is from. `logoUrl` null prints the name alone; `undefined` (an invoice not
   * saved yet has no issuer) uses the firm's own branding.
   */
  issuer: { name: string; address: string; logoUrl: string | null } | undefined;
  /** False for a template set to "No logo". */
  showLogo: boolean;
  clientName: string;
  number: string;
  issued: string;
  due: string;
  terms: string | null;
  lines: { key: string; description: string; quantity: string; amount: string }[];
  /** Label, amount and whether it is a total line. */
  totals: (readonly [string, string, boolean])[];
  discountReason: string | null;
  notes: string | null;
  memo: string | null;
  footer: string | null;
  /** The files attached, as "2 files attached"; null for none. */
  attachments: string | null;
}

/** The invoice's issuer as the document prints it; undefined while there is none. */
export const issuerOf = (issuer: Invoice['issuer'] | undefined): InvoiceDocumentModel['issuer'] =>
  issuer
    ? {
        name: issuer.legalName,
        address: [
          issuer.addressLine1,
          issuer.addressLine2,
          [issuer.city, issuer.state, issuer.postalCode].filter(Boolean).join(', '),
          issuer.country,
        ]
          .filter(Boolean)
          .join(' · '),
        logoUrl: issuer.logoUrl,
      }
    : undefined;

export const attachedText = (count: number) =>
  count === 0 ? null : count === 1 ? '1 file attached' : `${count} files attached`;

/** A saved invoice as its client-facing document; its issue day on the firm's calendar (`zone`). */
export function documentOf(i: Invoice, zone: string | undefined): InvoiceDocumentModel {
  return {
    issuer: issuerOf(i.issuer),
    showLogo: true,
    clientName: i.client.displayName,
    number: i.number,
    issued: dayText(i.issuedAt ?? i.scheduledFor, zone),
    due: dayText(i.dueOn),
    terms: i.paymentTerms ? paymentTermLabel(i.paymentTerms) : null,
    lines: i.lines.map((l) => ({
      key: l.id,
      description: l.description,
      quantity: String(l.quantity),
      amount: money(l.amountCents, i.currency),
    })),
    totals: [
      ['Subtotal', money(i.subtotalCents, i.currency), false] as const,
      ...(i.discountCents > 0
        ? [['Discount', `−${money(i.discountCents, i.currency)}`, false] as const]
        : []),
      ...(i.tax
        ? [[`Tax (${i.tax.rateBps / 100}%)`, money(i.tax.cents, i.currency), false] as const]
        : []),
      ['Total', money(i.totalCents, i.currency), true] as const,
      ...(i.amountPaidCents > 0
        ? [['Paid', `−${money(i.amountPaidCents, i.currency)}`, false] as const]
        : []),
      ['Balance due', money(i.balanceDueCents, i.currency), true] as const,
    ],
    discountReason: i.discountCents > 0 ? i.discountReason : null,
    notes: i.notesToClient,
    memo: i.memo ?? null,
    footer: i.footer ?? null,
    attachments: attachedText(i.attachments.length),
  };
}

/**
 * The head of the document: the issuer's logo (Client Portal Review 3 R10: the one for light
 * backgrounds, else the main one), with its name and address; the name alone without a logo.
 */
function DocumentHead({ document: d }: { document: InvoiceDocumentModel }) {
  const { firm } = useFirm();
  // An invoice not saved yet has no issuer: the firm's own branding, read with the layout's query.
  const info = useApiQuery(['firm', firm.id, 'branding'], () => portalAuth(firm.slug).info());
  const branding = info.data?.branding;
  const name = d.issuer?.name ?? firm.name;
  const logo = !d.showLogo
    ? null
    : d.issuer
      ? d.issuer.logoUrl
      : (branding?.logoLightUrl ?? branding?.logoUrl ?? null);
  return (
    <div data-testid="invoice-preview-logo" className="min-h-10">
      {logo ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- the firm's own uploaded file */}
          <img src={logo} alt={`${name} logo`} className="h-12 w-auto max-w-full object-contain" />
          <p className="mt-1 text-sm font-medium text-heading">{name}</p>
        </>
      ) : (
        <p className="font-display text-lg font-bold text-heading">{name}</p>
      )}
      {d.issuer?.address ? <p className="text-xs text-muted">{d.issuer.address}</p> : null}
    </div>
  );
}

/** The client-facing invoice, the same in every preview. */
export function InvoiceDocument({ document: d }: { document: InvoiceDocumentModel }) {
  return (
    <div data-testid="invoice-preview" className="flex flex-col gap-3 text-sm text-text">
      <DocumentHead document={d} />
      <div className="flex flex-wrap justify-between gap-2">
        <p>
          <span className="block text-xs text-muted">Bill to</span>
          <span className="font-semibold text-heading">{d.clientName}</span>
        </p>
        <p className="text-right">
          <span className="block text-xs text-muted">Invoice</span>
          <span className="font-semibold text-heading">{d.number}</span>
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-xs text-muted">Issued</dt>
          <dd>{d.issued}</dd>
        </div>
        {d.terms ? (
          <div>
            <dt className="text-xs text-muted">Terms</dt>
            <dd>{d.terms}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-xs text-muted">Due</dt>
          <dd>{d.due}</dd>
        </div>
      </dl>
      <table className="w-full text-left">
        <caption className="sr-only">The invoice&apos;s lines</caption>
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="py-1 font-medium">
              Description
            </th>
            <th scope="col" className="px-3 py-1 text-right font-medium">
              Qty
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => (
            <tr key={l.key} className="border-t border-divider align-top">
              <td className="py-1 wrap-anywhere whitespace-pre-wrap">{l.description}</td>
              <td className="px-3 py-1 text-right">{l.quantity}</td>
              <td className="py-1 text-right whitespace-nowrap">{l.amount}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="flex flex-col gap-1 border-t border-divider pt-2">
        {d.totals.map(([label, value, strong]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className={strong ? 'font-semibold text-heading' : 'text-muted'}>{label}</dt>
            <dd className={`${strong ? 'font-semibold text-heading' : 'text-text'} text-right`}>
              {value}
            </dd>
          </div>
        ))}
        {d.discountReason ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Discount reason</dt>
            <dd className="max-w-[65%] text-right break-words whitespace-pre-wrap text-text">
              {d.discountReason}
            </dd>
          </div>
        ) : null}
      </dl>
      {d.notes ? (
        <p className="rounded-lg bg-canvas p-3" data-testid="invoice-preview-notes">
          <span className="block text-xs text-muted">Notes</span>
          <span className="whitespace-pre-line">{d.notes}</span>
        </p>
      ) : null}
      {d.memo ? (
        <p className="whitespace-pre-line" data-testid="invoice-preview-memo">
          {d.memo}
        </p>
      ) : null}
      {d.attachments ? <p className="text-xs text-muted">{d.attachments}</p> : null}
      {d.footer ? (
        <p
          className="border-t border-divider pt-2 text-xs whitespace-pre-line text-muted"
          data-testid="invoice-preview-footer"
        >
          {d.footer}
        </p>
      ) : null}
    </div>
  );
}
