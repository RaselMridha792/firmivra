'use client';

import {
  PAY_LINK_ERRORS,
  type PayLinkInvoice,
  paymentTermLabel,
  resumeTokenFromHash,
} from '@firmivra/types';
import { Button, Card, PageContainer, Skeleton } from '@firmivra/ui';
import { Ban, CircleCheck, Clock, Printer } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import {
  InvoiceStatus,
  PayButton,
  PayError,
  day,
  money,
} from '../../../(client)/(tabs)/invoices/_components/invoice-parts';
import {
  InvoiceLines,
  InvoiceTotals,
} from '../../../(client)/invoices/[invoiceId]/_components/invoice-lines';
import {
  alreadyPaid,
  receiptsOf,
} from '../../../(client)/invoices/[invoiceId]/_components/receipts';
import { usePortal } from '../../../layout';
import { ButtonLink } from '../../_components/button-link';
import { FirmContactLinks } from '../../_components/firm-contact';

type State =
  | { kind: 'loading' }
  | { kind: 'open'; invoice: PayLinkInvoice }
  | { kind: 'ended' }
  | { kind: 'error'; message: string };

/** After Stripe: read again every 3 seconds, up to 10 times, until its confirmation arrives. */
const CHECK_AGAIN = { every: 3_000, times: 10 };

/**
 * /{firm}/pay#token=... (Client Portal Review 3 R10 and N1): an invoice email's View or Pay link.
 * It opens that one invoice without signing in. The token stays in the fragment (never sent in a
 * URL), is traded once for this browser's cookie for the invoice, and leaves the address bar. An
 * open invoice has Pay Now (Stripe's checkout, which comes back here), a paid one says Already paid
 * with its receipts, a canceled one says so. An ended link says how to get a new one. Signing in to
 * the portal is its own button.
 */
export function PayLinkScreen() {
  const { business } = usePortal();
  const slug = business.slug;
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [back, setBack] = useState<'success' | 'canceled' | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const token = resumeTokenFromHash(window.location.hash);
    const search = new URLSearchParams(window.location.search);
    const invoiceId = search.get('invoice');
    const checkout = search.get('checkout');
    const client = api.payLink(slug);
    const show = (invoice: PayLinkInvoice) => {
      // A reload reads the invoice from the cookie; the token is not kept in the address.
      window.history.replaceState(null, '', `${window.location.pathname}?invoice=${invoice.id}`);
      setBack(!token && (checkout === 'success' || checkout === 'canceled') ? checkout : null);
      setState({ kind: 'open', invoice });
    };
    const load = token
      ? client.open(token)
      : invoiceId
        ? client.get(invoiceId)
        : Promise.resolve(null);
    load
      .then((invoice) => (invoice ? show(invoice) : setState({ kind: 'ended' })))
      .catch((error: unknown) => {
        const code = errorCode(error);
        setState(
          code === 'LINK_INVALID' || code === 'VALIDATION_FAILED' || code === 'NOT_FOUND'
            ? { kind: 'ended' }
            : { kind: 'error', message: errorMessage(error, PAY_LINK_ERRORS) },
        );
      });
  }, [slug]);

  const waitingFor =
    back === 'success' && state.kind === 'open' && state.invoice.status !== 'PAID'
      ? state.invoice.id
      : null;
  useEffect(() => {
    if (!waitingFor) return;
    let left = CHECK_AGAIN.times;
    const timer = setInterval(() => {
      left -= 1;
      if (left <= 0) clearInterval(timer);
      api
        .payLink(slug)
        .get(waitingFor)
        .then((invoice) => setState({ kind: 'open', invoice }))
        // The page already shows the invoice; the next check may answer.
        .catch(() => undefined);
    }, CHECK_AGAIN.every);
    return () => clearInterval(timer);
  }, [slug, waitingFor]);

  return (
    <PageContainer className="py-8">
      <div data-testid="pay-link" className="mx-auto grid max-w-3xl gap-4 print:block">
        {state.kind === 'loading' ? (
          <Skeleton className="h-96 w-full" />
        ) : state.kind === 'open' ? (
          <LinkedInvoice
            invoice={state.invoice}
            back={back}
            onEnded={() => setState({ kind: 'ended' })}
          />
        ) : (
          <Ended message={state.kind === 'error' ? state.message : null} />
        )}
      </div>
    </PageContainer>
  );
}

/** N1: the link has expired or was turned off: how to get a new one, never a sign-in page. */
function Ended({ message }: { message: string | null }) {
  const { business } = usePortal();
  return (
    <Card className="grid gap-5" data-testid="pay-link-ended">
      <div className="grid gap-2">
        <h1 className="font-display text-3xl font-bold text-heading">
          {message ? 'We Could Not Open This Invoice' : 'This Payment Link Has Expired'}
        </h1>
        <p className="text-text">
          {message ??
            `A link works for 30 days, and ${business.name} can turn it off sooner. Ask ${business.name} to send the invoice again: the new email has a new link.`}
        </p>
      </div>
      <div className="rounded-card border border-border bg-surface p-4">
        <p className="mb-2 font-semibold text-heading">Contact {business.name}</p>
        <FirmContactLinks />
      </div>
      <SignIn />
    </Card>
  );
}

function SignIn() {
  const { business } = usePortal();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 print:hidden">
      <p className="text-sm text-text">All your invoices, documents and messages:</p>
      <ButtonLink variant="outline" href={`/${business.slug}/sign-in`} className="w-auto!">
        Sign In to Client Portal
      </ButtonLink>
    </div>
  );
}

function Note({
  icon,
  tone = 'bg-folder-surface',
  children,
  testId,
}: {
  icon: ReactNode;
  tone?: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={`flex items-center gap-3 rounded-lg p-3 text-sm text-heading ${tone}`}
    >
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

function LinkedInvoice({
  invoice: i,
  back,
  onEnded,
}: {
  invoice: PayLinkInvoice;
  back: 'success' | 'canceled' | null;
  onEnded: () => void;
}) {
  const { business } = usePortal();
  const slug = business.slug;
  const pay = useApiMutation(async ({ id, tipCents = 0 }: { id: string; tipCents?: number }) => {
    try {
      const link = await api.payLink(slug).pay(id, tipCents > 0 ? { tipCents } : {});
      if (link.url.startsWith('https://')) window.location.assign(link.url);
      return link;
    } catch (error) {
      // The firm turned the link off, or it ran out, while the page was open.
      if (errorCode(error) === 'LINK_INVALID') onEnded();
      throw error;
    }
  });
  const paid = alreadyPaid(i);
  const receipts = receiptsOf(i);
  const due = i.balanceDueCents > 0 && i.status !== 'CANCELED';
  const facts: [string, string][] = [
    ['Issue Date', day(i.issuedOn)],
    ['Due Date', i.dueOn ? day(i.dueOn) : 'N/A'],
    ...(i.paymentTerms
      ? [['Payment Terms', paymentTermLabel(i.paymentTerms)] as [string, string]]
      : []),
  ];
  return (
    // Printed as blocks: a grid row does not grow with the table's header on each new page.
    <Card className="grid min-w-0 gap-6 print:block print:space-y-6">
      <header className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-heading">{i.issuer?.legalName ?? business.name}</p>
          <h1 className="font-display text-3xl font-bold text-heading">Invoice {i.number}</h1>
          <p className="wrap-anywhere text-text">{i.title}</p>
        </div>
        <InvoiceStatus invoice={i} />
      </header>
      {paid ? (
        <Note
          testId="already-paid"
          tone="bg-success-soft"
          icon={<CircleCheck aria-hidden className="size-5 shrink-0 text-success" />}
        >
          Already paid{i.paidAt ? ` on ${day(i.paidAt)}` : ''}. Nothing more is due on this invoice.
        </Note>
      ) : i.status === 'CANCELED' ? (
        <Note testId="invoice-canceled" icon={<Ban aria-hidden className="size-5 shrink-0" />}>
          {business.name} canceled this invoice{i.canceledAt ? ` on ${day(i.canceledAt)}` : ''}.
          There is nothing to pay.
        </Note>
      ) : i.paymentProcessing || back === 'success' ? (
        <Note testId="pay-processing" icon={<Clock aria-hidden className="size-5 shrink-0" />}>
          Thank you. Your payment was submitted; this invoice shows as paid once it is confirmed.
        </Note>
      ) : back === 'canceled' ? (
        <Note testId="pay-canceled" icon={<Ban aria-hidden className="size-5 shrink-0" />}>
          The payment was canceled. Nothing was charged.
        </Note>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd
              className={
                label === 'Due Date' && i.overdue ? 'font-semibold text-danger' : 'text-heading'
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <InvoiceLines invoice={i} />
      <InvoiceTotals invoice={i} />
      {i.notesToClient ? (
        <p className="rounded-lg bg-canvas p-3 text-sm wrap-anywhere whitespace-pre-line">
          <span className="block text-xs text-muted">Notes</span>
          {i.notesToClient}
        </p>
      ) : null}
      {i.memo ? <p className="text-sm whitespace-pre-line text-text">{i.memo}</p> : null}
      {i.footer ? (
        <p className="border-t border-divider pt-2 text-xs whitespace-pre-line text-muted">
          {i.footer}
        </p>
      ) : null}
      {receipts.length > 0 ? (
        <section aria-labelledby="link-receipts" className="grid gap-2">
          <h2 id="link-receipts" className="font-display text-xl font-bold text-heading">
            {receipts.length === 1 ? 'Receipt' : 'Receipts'}
          </h2>
          <ul className="grid gap-2 text-sm" data-testid="pay-link-receipts">
            {receipts.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap justify-between gap-2 rounded-lg border border-border p-3"
              >
                <span>
                  Paid {day(r.paidOn)} · {r.method}
                </span>
                <span className="font-semibold text-heading">
                  {money(r.amountCents, r.currency)}
                  {r.tipCents > 0 ? ` + ${money(r.tipCents, r.currency)} tip` : ''}
                  {r.refundedCents > 0 ? `, refunded ${money(r.refundedCents, r.currency)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {due && !i.canPay && !i.paymentProcessing ? (
        <div className="grid gap-2 rounded-lg bg-canvas p-3 text-sm" data-testid="pay-offline">
          <p>Online payment is not available for this invoice now. Contact the firm to pay:</p>
          <FirmContactLinks />
        </div>
      ) : null}
      <PayError pay={pay} />
      <div className="flex flex-wrap gap-2 print:hidden">
        {i.canPay && !paid && back !== 'success' ? <PayButton invoice={i} pay={pay} /> : null}
        <Button variant="secondary" onClick={() => window.print()} className="cursor-pointer">
          <Printer aria-hidden className="size-4" /> Print or save as PDF
        </Button>
      </div>
      <p className="text-xs text-muted print:hidden">
        This link opens only this invoice and works until {day(i.linkExpiresAt)}.
      </p>
      <SignIn />
    </Card>
  );
}
