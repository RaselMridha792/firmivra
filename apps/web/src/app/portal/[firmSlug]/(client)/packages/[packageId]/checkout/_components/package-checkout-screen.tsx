'use client';

import {
  ApiRequestError,
  type PackageCheckoutQuote,
  type PackageOrder,
  packageOrderStatusLabel,
  type PublicPackageDetails,
} from '@firmivra/types';
import { Button, Card, Checkbox, Input, Skeleton } from '@firmivra/ui';
import { ArrowLeft, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../../lib/errors';
import { checkText } from '../../../../../../../../lib/promotion-check-text';
import { useApiMutation, useApiQuery } from '../../../../../../../../lib/query';
import { ButtonLink } from '../../../../../(public)/_components/button-link';
import { usePortal } from '../../../../../layout';

const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

const ERRORS: Record<string, string> = {
  PACKAGE_NOT_AVAILABLE:
    'This package is not offered online right now. Contact the firm to ask about it.',
  QUOTE_REQUIRED: 'This package is priced by quote. Ask the firm about it.',
  IDEMPOTENCY_KEY_REUSED: 'This order was already placed. Reload the page to start a new one.',
  NOT_FOUND: 'This package is not available. Check the link, or contact the firm.',
};
const ORDER_ERRORS: Record<string, string> = {
  NOT_FOUND: 'This order is not available. Check the link, or contact the firm.',
  VALIDATION_FAILED: 'This order is not available. Check the link, or contact the firm.',
};
/** R13: what the client can do in this checkout, whatever the code's state. */
const REFUSED_NEXT =
  ' You can also place the order without the code, at the regular price. Your add-ons and the code you typed are kept.';

const newKey = () => crypto.randomUUID();

/**
 * /{firm}/packages/{packageId}/checkout (Services & Pricing Review 3 R3/R10, R13). The client
 * chooses the add-ons the firm offers and may enter one promo code; the totals (base, add-ons,
 * discounts, tax, total) always come from the API. A code that does not apply is explained beside
 * its field (a code for new clients entered by an existing client too), and the code and the
 * add-ons stay as entered. Tax is on the taxable part only, which is named when it is not the
 * whole subtotal. A $0 total needs no card: Place Order completes it, and the order reads
 * "Confirmed — no payment due" (never an invoice, never "Canceled"). Anything else makes an
 * invoice the client pays with Pay Now. One key per choice, so a second click never makes a
 * second order. A placed order stays at `?order=`: a reload, or the confirmation email's link,
 * shows the same order with its final pricing and its status.
 */
export function PackageCheckoutScreen({
  packageId,
  orderId = null,
}: {
  packageId: string;
  orderId?: string | null;
}) {
  const { business } = usePortal();
  const slug = business.slug;
  const pkg = useApiQuery(['public-package', slug, packageId], () =>
    api.publicPackages(slug).get(packageId),
  );
  const details = pkg.data?.state === 'LIVE' ? pkg.data.details : null;
  if (orderId) {
    // The order is the client's own record: it shows whatever became of the package since.
    return (
      <div className="mx-auto grid max-w-3xl gap-4" data-testid="package-checkout">
        <Link
          href={`/${slug}/packages/${packageId}`}
          className="inline-flex items-center gap-2 text-firm-text underline"
        >
          <ArrowLeft aria-hidden className="size-4" /> Back to the package
        </Link>
        <SavedOrder orderId={orderId} />
      </div>
    );
  }
  return (
    <div className="mx-auto grid max-w-3xl gap-4" data-testid="package-checkout">
      <Link
        href={`/${slug}/packages/${packageId}`}
        className="inline-flex items-center gap-2 text-firm-text underline"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to the package
      </Link>
      {pkg.isPending ? (
        <Card className="grid gap-3">
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-32 w-full" />
        </Card>
      ) : details && details.packagePriceCents !== null ? (
        <Checkout packageId={packageId} details={details} />
      ) : (
        <Card className="grid gap-2" data-testid="checkout-unavailable">
          <h1 className="font-display text-3xl font-bold text-heading">Checkout</h1>
          <p role="alert" className="text-text">
            {details ? ERRORS['QUOTE_REQUIRED'] : ERRORS['PACKAGE_NOT_AVAILABLE']}
          </p>
        </Card>
      )}
    </div>
  );
}

function Checkout({ packageId, details }: { packageId: string; details: PublicPackageDetails }) {
  const { business } = usePortal();
  const slug = business.slug;
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  // What is typed, and the code the totals were asked for: the typed text is never cleared for the
  // client, whatever the code's state.
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string>();
  const [key, setKey] = useState(newKey);
  const [order, setOrder] = useState<PackageOrder>();
  const quote = useApiQuery(['package-checkout', slug, packageId, addOnIds.join(','), code], () =>
    api.packageCheckout(slug).quote(packageId, { addOnIds, promoCode: code }),
  );
  const place = useApiMutation(
    () =>
      api
        .packageCheckout(slug)
        .placeOrder(packageId, { addOnIds, promoCode: code, idempotencyKey: key }),
    {
      onSuccess: (placed) => {
        setOrder(placed);
        // The order's own address: a reload shows this order, never a second checkout.
        window.history.replaceState(
          null,
          '',
          `/${slug}/packages/${packageId}/checkout?order=${placed.id}`,
        );
      },
    },
  );
  // A changed choice is a new order, with a new key.
  const choose = (change: () => void) => {
    change();
    setKey(newKey());
    place.reset();
  };
  const q = quote.data;
  const promo = q?.promo ?? null;
  const refused = promo !== null && promo.result !== 'APPLIES';
  const apply = () => {
    const next = typed.trim().toUpperCase();
    if (!next) {
      setCodeError('Enter the code.');
      document.getElementById('checkout-code')?.focus();
      return;
    }
    setCodeError(undefined);
    choose(() => setCode(next));
  };
  const removeCode = () => {
    setCodeError(undefined);
    choose(() => {
      setCode(null);
      setTyped('');
    });
  };
  const submit = () => {
    if (refused) {
      setCodeError('Remove this code or enter another one to place the order.');
      document.getElementById('checkout-code')?.focus();
      return;
    }
    place.mutate(undefined);
  };

  if (order) return <Placed order={order} />;
  const offered = details.addOns.filter((a) => a.id);
  return (
    <Card className="grid min-w-0 gap-6">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl font-bold text-heading">Checkout</h1>
        <p className="text-text" data-testid="checkout-package">
          {details.name}
        </p>
      </header>

      {offered.length ? (
        <section aria-labelledby="checkout-add-ons" className="grid gap-2">
          <h2 id="checkout-add-ons" className="font-semibold text-heading">
            Optional add-ons
          </h2>
          <ul className="grid gap-2" data-testid="checkout-add-ons">
            {offered.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-2">
                <Checkbox
                  label={a.name}
                  checked={addOnIds.includes(a.id!)}
                  onChange={(event) =>
                    choose(() =>
                      setAddOnIds((ids) =>
                        event.target.checked ? [...ids, a.id!] : ids.filter((x) => x !== a.id),
                      ),
                    )
                  }
                />
                <span className="font-semibold text-text">+ {money(a.priceCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="checkout-promo" className="grid gap-2">
        <h2 id="checkout-promo" className="font-semibold text-heading">
          Promo code
        </h2>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-48">
            <Input
              id="checkout-code"
              label="Promo code (optional)"
              value={typed}
              error={codeError}
              autoComplete="off"
              onChange={(event) => {
                setTyped(event.target.value.toUpperCase());
                setCodeError(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  apply();
                }
              }}
            />
          </div>
          <Button variant="secondary" onClick={apply} data-testid="checkout-apply-code">
            Apply
          </Button>
          {code ? (
            <Button variant="secondary" onClick={removeCode} data-testid="checkout-remove-code">
              Remove Code
            </Button>
          ) : null}
        </div>
        {promo ? (
          <p
            role={refused ? 'alert' : 'status'}
            data-testid="checkout-promo-state"
            data-state={promo.result}
            className={`rounded-lg p-3 text-sm font-semibold ${refused ? 'bg-warning-soft text-text' : 'bg-success-soft text-success'}`}
          >
            {checkText(promo)}
            {refused ? REFUSED_NEXT : null}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="checkout-totals" className="grid gap-2">
        <h2 id="checkout-totals" className="font-semibold text-heading">
          Order summary
        </h2>
        {q ? (
          <Totals quote={q} />
        ) : quote.isError ? (
          <p role="alert" className="text-danger" data-testid="checkout-error">
            {errorMessage(quote.error, ERRORS)}
          </p>
        ) : (
          <Skeleton className="h-32 w-full" />
        )}
      </section>

      {q ? (
        <div className="grid gap-2">
          {q.paymentRequired ? (
            <p className="text-sm text-muted" data-testid="checkout-next">
              Place the order to get its invoice. You pay the invoice on the next page; nothing is
              charged here.
            </p>
          ) : (
            <p
              className="rounded-lg bg-success-soft p-3 text-sm font-semibold text-success"
              data-testid="checkout-no-card"
            >
              Nothing to pay. No card is needed: place the order to complete it.
            </p>
          )}
          {place.isError ? (
            <p role="alert" className="text-sm text-danger" data-testid="checkout-error">
              {place.error instanceof ApiRequestError && place.error.code === 'PROMO_NOT_APPLICABLE'
                ? `${place.error.message} Your add-ons and the code you typed are kept.`
                : errorMessage(place.error, ERRORS)}
            </p>
          ) : null}
          <Button
            className="w-full"
            disabled={place.isPending || quote.isFetching}
            onClick={submit}
            data-testid="checkout-place"
          >
            {place.isPending
              ? 'Placing the order…'
              : q.paymentRequired
                ? 'Place Order'
                : 'Complete $0 Order'}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Totals({ quote: q }: { quote: PackageCheckoutQuote }) {
  const row = 'flex flex-wrap justify-between gap-2';
  // Only some of the order is taxed (a package with taxable and non-taxable services).
  const partly = q.taxRateBps > 0 && q.taxableCents > 0 && q.taxableCents < q.subtotalCents;
  return (
    <dl className="grid gap-2 rounded-card border border-border p-4" data-testid="checkout-totals">
      <div className={row} data-testid="total-base">
        <dt className="text-text">{q.packageName}</dt>
        <dd className="text-heading">{money(q.baseCents)}</dd>
      </div>
      {q.addOns.map((a) => (
        <div key={a.id} className={row} data-testid="total-add-on">
          <dt className="text-text">Add-on: {a.name}</dt>
          <dd className="text-heading">{money(a.priceCents)}</dd>
        </div>
      ))}
      <div className={`${row} border-t border-border pt-2`} data-testid="total-subtotal">
        <dt className="text-text">Subtotal</dt>
        <dd className="text-heading">{money(q.subtotalCents)}</dd>
      </div>
      {q.discounts.map((d) => (
        <div key={`${d.name}-${d.code ?? ''}`} className={row} data-testid="total-discount">
          <dt className="text-text">Discount: {d.name}</dt>
          <dd className="text-success">−{money(d.cents)}</dd>
        </div>
      ))}
      <div className={row} data-testid="total-tax">
        <dt className="text-text">Tax{q.taxRateBps ? ` (${q.taxRateBps / 100}%)` : ''}</dt>
        <dd className="text-heading">{money(q.taxCents)}</dd>
        {partly ? (
          // Under the row, full width: on a phone the amount stays beside "Tax".
          <dd className="basis-full text-sm text-muted" data-testid="total-taxable">
            On the taxable services only: {money(q.taxableCents)} of this order before discounts.
          </dd>
        ) : null}
      </div>
      <div
        className={`${row} border-t border-border pt-2 text-lg font-bold`}
        data-testid="total-total"
      >
        <dt className="text-heading">Total</dt>
        <dd className="text-heading">{money(q.totalCents)}</dd>
      </div>
    </dl>
  );
}

/** One of the client's own orders, read again from the API (a reload, or the email's link). */
function SavedOrder({ orderId }: { orderId: string }) {
  const { business } = usePortal();
  const order = useApiQuery(['package-order', business.slug, orderId], () =>
    api.packageCheckout(business.slug).order(orderId),
  );
  if (order.data) return <Placed order={order.data} />;
  return (
    <Card className="grid gap-3" data-testid="checkout-order-loading">
      {order.isError ? (
        <>
          <h1 className="font-display text-3xl font-bold text-heading">Your Order</h1>
          <p role="alert" className="text-text" data-testid="checkout-order-error">
            {errorMessage(order.error, ORDER_ERRORS)}
          </p>
        </>
      ) : (
        <>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-32 w-full" />
        </>
      )}
    </Card>
  );
}

function Placed({ order }: { order: PackageOrder }) {
  const { business } = usePortal();
  const slug = business.slug;
  const paid = order.status === 'PAID';
  const canceled = order.status === 'CANCELLED';
  const free = paid && order.totalCents === 0;
  const row = 'flex flex-wrap justify-between gap-2';
  const baseCents = order.subtotalCents - order.addOns.reduce((sum, a) => sum + a.priceCents, 0);
  return (
    <Card className="grid gap-4" data-testid="checkout-placed">
      <div role="status" className="grid gap-2">
        <h1 className="flex items-center gap-2 font-display text-3xl font-bold text-heading">
          {canceled ? null : <CircleCheck aria-hidden className="size-7 text-success" />}
          {canceled ? 'Order Canceled' : paid ? 'Order Confirmed' : 'Order Placed'}
        </h1>
        <p
          className={`w-fit rounded-lg px-3 py-1 text-sm font-semibold ${paid ? 'bg-success-soft text-success' : 'bg-warning-soft text-text'}`}
          data-testid="order-status"
        >
          {packageOrderStatusLabel(order)}
        </p>
        <p className="text-text">
          {canceled
            ? `Your order for ${order.packageName} was canceled. Contact the firm if you have a question about it.`
            : free
              ? `Your order for ${order.packageName} is complete. The total was ${money(order.totalCents)}, so there was nothing to pay and no card was needed.`
              : paid
                ? `Your order for ${order.packageName} is complete. Invoice ${order.invoiceNumber ?? ''} for ${money(order.totalCents)} is paid.`
                : `Your order for ${order.packageName} is placed. Pay invoice ${order.invoiceNumber ?? ''} for ${money(order.totalCents)} to complete it.`}
        </p>
      </div>
      {/* R3/R10: the final pricing as it was ordered, kept with the order. */}
      <dl className="grid gap-2 rounded-card border border-border p-4" data-testid="order-totals">
        <div className={row} data-testid="order-base">
          <dt className="text-text">{order.packageName}</dt>
          <dd className="text-heading">{money(baseCents)}</dd>
        </div>
        {order.addOns.map((a) => (
          <div key={a.name} className={row} data-testid="order-add-on">
            <dt className="text-text">Add-on: {a.name}</dt>
            <dd className="text-heading">{money(a.priceCents)}</dd>
          </div>
        ))}
        <div className={`${row} border-t border-border pt-2`} data-testid="order-subtotal">
          <dt className="text-text">Subtotal</dt>
          <dd className="text-heading">{money(order.subtotalCents)}</dd>
        </div>
        {order.discountCents > 0 ? (
          <div className={row} data-testid="order-discount">
            <dt className="text-text">
              Discount{order.discountReason ? `: ${order.discountReason}` : ''}
            </dt>
            <dd className="text-success">−{money(order.discountCents)}</dd>
          </div>
        ) : null}
        <div className={row} data-testid="order-tax">
          <dt className="text-text">Tax</dt>
          <dd className="text-heading">{money(order.taxCents)}</dd>
        </div>
        <div
          className={`${row} border-t border-border pt-2 text-lg font-bold`}
          data-testid="order-total"
        >
          <dt className="text-heading">Total</dt>
          <dd className="text-heading">{money(order.totalCents)}</dd>
        </div>
      </dl>
      {order.status === 'AWAITING_PAYMENT' && order.invoiceId ? (
        <ButtonLink href={`/${slug}/invoices/${order.invoiceId}`}>Pay the Invoice</ButtonLink>
      ) : (
        <ButtonLink variant="outline" href={`/${slug}/services`}>
          Go to My Services
        </ButtonLink>
      )}
    </Card>
  );
}
