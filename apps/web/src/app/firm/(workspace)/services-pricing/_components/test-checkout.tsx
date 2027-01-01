'use client';

import {
  ApiRequestError,
  type PackageCheckoutQuote,
  type PackageOrder,
  type PackageOrderKind,
  type PackageOrderList,
  packageOrderStatusLabel,
  type PackageOrderSummary,
  type ServicePackage,
  type TestCheckoutRequest,
} from '@firmivra/types';
import { Badge, Button, Checkbox, Input, Modal, Select, Tabs } from '@firmivra/ui';
import { Flask } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { checkText } from '../../../../../lib/promotion-check-text';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { CATALOG_KEY, money, Quiet } from './catalog-shared';
import { Panel } from './package-parts';

const ERRORS: Record<string, string> = {
  PACKAGE_NOT_AVAILABLE: 'An archived package cannot be ordered.',
  QUOTE_REQUIRED: 'This package has no price yet: an included service is quoted.',
  DOUBLE_DISCOUNT: 'Use a promo code or your own discount, not both on one order.',
  INVALID_DISCOUNT:
    'This discount cannot be used. Use a percentage up to 100%, or an amount no more than the order costs: the total cannot go below $0.',
  IDEMPOTENCY_KEY_REUSED: 'This test order was already placed. Close and start a new one.',
  NOT_FOUND: 'This package or client is not available.',
  FORBIDDEN: 'Only an Owner or Admin can place a test order.',
};
const NO_EFFECT =
  'No charge was made, nothing was sent to the client, and it is not counted in sales.';
const newKey = () => crypto.randomUUID();
type DiscountKind = 'NONE' | 'PERCENTAGE' | 'FIXED';

/**
 * Services & Pricing Review 3 R9: the package's labeled sandbox. A test order runs the same
 * checkout a client gets (add-ons, a promo code, the totals) and completes with no invoice, no
 * charge, no notice to the client and no promotion use. Real and test orders are counted apart,
 * the promotion uses of each too, and the list shows one kind at a time: sales by default, test
 * orders only under their own "Test orders" filter. `open` is held by the page so Preview as
 * Client can start a test checkout too.
 */
export function TestCheckoutPanel({
  pkg,
  open,
  onOpenChange,
}: {
  pkg: ServicePackage | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [kind, setKind] = useState<PackageOrderKind>('REAL');
  const zone = useFirmZone();
  const key = [...CATALOG_KEY, 'package', pkg?.id ?? '', 'orders'];
  const summary = useApiQuery<PackageOrderSummary | null>(key, () =>
    pkg ? api.packageTestCheckout.summary(pkg.id) : Promise.resolve(null),
  );
  const list = useApiQuery<PackageOrderList | null>([...key, kind], () =>
    pkg ? api.packageTestCheckout.orders(pkg.id, kind) : Promise.resolve(null),
  );
  const s = summary.data;
  const rows = list.data?.kind === kind ? list.data : null;
  return (
    <Panel
      title="Test Checkout"
      aside={<Badge tone="warning">Test mode</Badge>}
      testId="test-checkout"
    >
      <p className="text-sm text-text">
        Try this package&apos;s checkout with its add-ons and a promo code. A test order makes no
        charge, sends nothing to the client and is not counted in sales.
      </p>
      {s ? (
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-sm" data-testid="order-counts">
          <dt className="text-text">Orders (sales)</dt>
          <dd className="text-right text-heading" data-testid="orders-real">
            {s.real.count} · {money(s.real.totalCents)}
          </dd>
          <dt className="text-text">Promotions used on orders</dt>
          <dd className="text-right text-heading" data-testid="promo-uses-real">
            {s.real.promoUses}
          </dd>
          <dt className="text-text">Test orders (not sales)</dt>
          <dd className="text-right text-heading" data-testid="orders-test">
            {s.test.count} · {money(s.test.totalCents)}
          </dd>
          <dt className="text-text">Promotions tried on test orders (not redemptions)</dt>
          <dd className="text-right text-heading" data-testid="promo-uses-test">
            {s.test.promoUses}
          </dd>
        </dl>
      ) : summary.isError ? (
        <Quiet>The order counts are not available right now.</Quiet>
      ) : null}
      <div className="mt-3">
        <Button
          variant="outline"
          disabled={!pkg || pkg.status === 'ARCHIVED'}
          onClick={() => onOpenChange(true)}
          data-testid="test-checkout-open"
        >
          <Flask aria-hidden weight="bold" className="size-4" /> Start Test Checkout
        </Button>
      </div>
      <section className="mt-4 grid gap-2" aria-label="Orders of this package">
        <Tabs
          variant="segmented"
          label="Orders to show"
          value={kind}
          onChange={(id) => setKind(id as PackageOrderKind)}
          items={[
            { id: 'REAL', label: 'Orders', ...(s ? { count: s.real.count } : {}) },
            { id: 'TEST', label: 'Test orders', ...(s ? { count: s.test.count } : {}) },
          ]}
        />
        {rows ? (
          rows.items.length ? (
            <>
              <ul className="grid gap-2 text-sm" data-testid="package-orders" data-kind={kind}>
                {rows.items.map((o) => (
                  <li
                    key={o.id}
                    className="grid gap-1 rounded-lg border border-border p-2"
                    data-testid="package-order"
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2 text-heading">
                        {o.isTest ? <Badge tone="warning">Test</Badge> : null}
                        <span className="truncate">{o.clientName}</span>
                      </span>
                      <span className="font-semibold text-heading">{money(o.totalCents)}</span>
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <span>{zonedWhen(o.createdAt, zone)}</span>
                      <span>
                        {o.promoCode ? `Code ${o.promoCode} · ` : ''}
                        {o.isTest ? 'Test, no charge' : packageOrderStatusLabel(o)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {rows.total > rows.items.length ? (
                <Quiet>
                  Showing the latest {rows.items.length} of {rows.total}.
                </Quiet>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted" data-testid="package-orders-empty">
              {kind === 'TEST'
                ? 'No test orders yet. Start a test checkout to try this package.'
                : 'No orders yet. Test orders are never listed here; they are under Test orders.'}
            </p>
          )
        ) : list.isError ? (
          <Quiet>The orders are not available right now.</Quiet>
        ) : (
          <Quiet>Loading the orders…</Quiet>
        )}
      </section>
      {open && pkg ? (
        <TestCheckoutDialog
          pkg={pkg}
          onClose={() => onOpenChange(false)}
          onPlaced={() => setKind('TEST')}
        />
      ) : null}
    </Panel>
  );
}

function TestCheckoutDialog({
  pkg,
  onClose,
  onPlaced,
}: {
  pkg: ServicePackage;
  onClose: () => void;
  /** A test order was made: the list turns to the Test orders filter, where it is. */
  onPlaced: () => void;
}) {
  const clients = useApiQuery([...CATALOG_KEY, 'test-checkout-clients'], () =>
    api.clients.list({ limit: 100 }),
  );
  const [clientId, setClientId] = useState('');
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [kind, setKind] = useState<DiscountKind>('NONE');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState<{ client?: string; reason?: string; code?: string }>({});
  const [key, setKey] = useState(newKey);
  const [order, setOrder] = useState<PackageOrder>();

  // Percent as typed (25 is 25%) to basis points; dollars to cents.
  const number = Number(amount);
  const value =
    kind === 'NONE' || amount.trim() === '' || !Number.isFinite(number)
      ? null
      : Math.round(number * 100);
  const discount =
    kind !== 'NONE' && value !== null
      ? { type: kind, value, reason: reason.trim() || 'Test discount' }
      : null;
  const body: TestCheckoutRequest = { clientId, addOnIds, promoCode: code, discount };
  const quote = useApiQuery<PackageCheckoutQuote | null>(
    [...CATALOG_KEY, 'test-quote', pkg.id, clientId, addOnIds.join(','), code, kind, value],
    () => (clientId ? api.packageTestCheckout.quote(pkg.id, body) : Promise.resolve(null)),
  );
  const place = useApiMutation(
    () => api.packageTestCheckout.placeOrder(pkg.id, { ...body, idempotencyKey: key }),
    {
      onSuccess: (placed) => {
        setOrder(placed);
        onPlaced();
      },
      // The package's counts and lists, and the promotions' own test counts.
      invalidate: [...CATALOG_KEY],
    },
  );
  const choose = (change: () => void) => {
    change();
    setKey(newKey());
    place.reset();
  };
  const q = quote.data;
  const promo = q?.promo ?? null;
  const refused = promo !== null && promo.result !== 'APPLIES';
  const submit = () => {
    const next = {
      ...(clientId ? {} : { client: 'Choose a client.' }),
      ...(discount && !reason.trim() ? { reason: 'Enter the reason for the discount.' } : {}),
      ...(refused ? { code: 'Remove this code or enter another one.' } : {}),
    };
    setMissing(next);
    const first = next.client ? 'test-client' : next.reason ? 'test-reason' : 'test-code';
    if (next.client || next.reason || next.code) {
      document.getElementById(first)?.focus();
      return;
    }
    place.mutate(undefined);
  };
  const offered = pkg.addOns.filter((a) => a.offered && a.id);

  if (order) {
    return (
      <Modal
        open
        title="Test Order Complete"
        onClose={onClose}
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div role="status" className="space-y-2" data-testid="test-order-done">
          <p className="flex flex-wrap items-center gap-2 text-text">
            <Badge tone="warning">Test</Badge>
            {pkg.name}: {money(order.totalCents)}
          </p>
          <p className="text-sm text-text">{NO_EFFECT}</p>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      open
      title="Test Checkout"
      subtitle={`A test order for ${pkg.name}. No charge is made and the client is not told.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={place.isPending || quote.isFetching}
            onClick={submit}
            data-testid="test-order-place"
          >
            {place.isPending ? 'Placing…' : 'Place Test Order'}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="test-checkout-form">
        <p className="rounded-lg bg-warning-soft p-3 text-sm font-semibold text-text">
          Test mode: nothing here charges a card, makes an invoice or uses a promotion.
        </p>
        <Select
          id="test-client"
          label="Order as client"
          value={clientId}
          error={missing.client}
          onChange={(event) => choose(() => setClientId(event.target.value))}
          options={[
            {
              value: '',
              label: clients.isError ? 'Not available right now' : 'Choose a client',
            },
            ...(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        {offered.length ? (
          <fieldset className="grid gap-1">
            <legend className="text-sm font-medium text-heading">Add-ons</legend>
            {offered.map((a) => (
              <Checkbox
                key={a.id}
                label={`${a.name} (+ ${money(a.priceCents)})`}
                checked={addOnIds.includes(a.id!)}
                onChange={(event) =>
                  choose(() =>
                    setAddOnIds((ids) =>
                      event.target.checked ? [...ids, a.id!] : ids.filter((x) => x !== a.id),
                    ),
                  )
                }
              />
            ))}
          </fieldset>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-40">
            <Input
              id="test-code"
              label="Promo code"
              value={typed}
              error={missing.code}
              onChange={(event) => setTyped(event.target.value.toUpperCase())}
            />
          </div>
          <Button
            variant="secondary"
            data-testid="test-apply-code"
            onClick={() => {
              setMissing({});
              choose(() => setCode(typed.trim() || null));
            }}
          >
            Apply
          </Button>
        </div>
        {promo ? (
          <p
            role={refused ? 'alert' : 'status'}
            data-testid="test-promo-state"
            data-state={promo.result}
            className={`rounded-lg p-3 text-sm font-semibold ${refused ? 'bg-warning-soft text-text' : 'bg-success-soft text-success'}`}
          >
            {checkText(promo)}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Your own discount"
            value={kind}
            onChange={(event) => choose(() => setKind(event.target.value as DiscountKind))}
            options={[
              { value: 'NONE', label: 'None' },
              { value: 'PERCENTAGE', label: 'Percentage (%)' },
              { value: 'FIXED', label: 'Fixed amount ($)' },
            ]}
          />
          {kind !== 'NONE' ? (
            <Input
              label={kind === 'PERCENTAGE' ? 'Percent off' : 'Amount off ($)'}
              inputMode="decimal"
              value={amount}
              onChange={(event) => choose(() => setAmount(event.target.value))}
            />
          ) : null}
        </div>
        {kind !== 'NONE' ? (
          <Input
            id="test-reason"
            label="Reason for the discount"
            value={reason}
            error={missing.reason}
            maxLength={200}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        {q ? (
          <dl
            className="grid grid-cols-[1fr_auto] gap-y-1 rounded-lg border border-border p-3 text-sm"
            data-testid="test-totals"
          >
            <dt className="text-text">Package</dt>
            <dd className="text-right text-heading">{money(q.baseCents)}</dd>
            {q.addOns.map((a) => (
              <FragmentRow key={a.id} label={`Add-on: ${a.name}`} value={money(a.priceCents)} />
            ))}
            {q.discounts.map((d) => (
              <FragmentRow
                key={`${d.kind}-${d.name}`}
                label={d.kind === 'MANUAL' ? 'Your own discount' : `Discount: ${d.name}`}
                value={`−${money(d.cents)}`}
              />
            ))}
            <dt className="text-text">Tax</dt>
            <dd className="text-right text-heading">{money(q.taxCents)}</dd>
            <dt className="font-bold text-heading">Total</dt>
            <dd className="text-right font-bold text-heading" data-testid="test-total">
              {money(q.totalCents)}
            </dd>
          </dl>
        ) : quote.isError ? (
          <p role="alert" className="text-sm text-danger" data-testid="test-quote-error">
            {errorMessage(quote.error, ERRORS)}
          </p>
        ) : null}
        {place.isError ? (
          <p role="alert" className="text-sm text-danger" data-testid="test-order-error">
            {place.error instanceof ApiRequestError && place.error.code === 'PROMO_NOT_APPLICABLE'
              ? place.error.message
              : errorMessage(place.error, ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-text">{label}</dt>
      <dd className="text-right text-heading">{value}</dd>
    </>
  );
}
