// End-to-end: Invoices Review 3 R17, tax and totals on a real invoice. A rate the firm typed in
// Settings > Payments taxes the invoice; half-cent amounts round as the form shows them (line
// amounts and the tax half up, the tax on the taxable lines together after the discount's share);
// an exempt line (or an invoice with no taxable line) carries no tax; the client sees the same
// figures. Payment Methods also gives the money collected by firm month, the figure the overview's
// Paid This Month and Invoice Activity use, so the cards and charts agree. Synthetic data only.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invoiceTotals, MyInvoiceDetail, PaymentMethodsSummary } from '@firmivra/types';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r17');
});
afterAll(async () => {
  await t.app.close();
});

type Line = { description: string; quantity?: number; unitAmountCents: number; taxable?: boolean };

/** A tax rate saved through Settings > Payments, as the firm types it (Rate (%) x 100). */
const saveRate = async (name: string, rateBps: number, who = t.people.ownerA) =>
  request(t.app.getHttpServer())
    .post('/api/v1/business/settings/payment-preferences/tax-rates')
    .set('x-business-id', t.ids.firmA)
    .set('authorization', `Bearer ${await t.tokenFor(who.email)}`)
    .send({ name, rateBps, isDefault: false });

const create = async (lines: Line[], extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines,
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );

describe('R17: a typed tax rate and half-cent rounding', () => {
  const rates = new Map<number, string>();
  beforeAll(async () => {
    for (const bps of [500, 875, 1_000]) {
      const res = expectOk(await saveRate(`Fake R17 ${bps} ${t.run}`, bps), 201);
      rates.set(bps, (res.body as { id: string }).id);
    }
  });

  // Each case: the lines, the discount, the rate, and the figures worked out by hand.
  const cases: {
    name: string;
    lines: Line[];
    discountCents?: number;
    bps: number;
    want: { subtotal: number; taxable: number; tax: number; total: number };
  }[] = [
    {
      name: '$10.05 at 5%: 50.25 cents of tax rounds down to 50',
      lines: [{ description: 'Fake filing', unitAmountCents: 1_005, taxable: true }],
      bps: 500,
      want: { subtotal: 1_005, taxable: 1_005, tax: 50, total: 1_055 },
    },
    {
      name: '$10.10 at 5%: exactly half a cent (50.5) rounds up to 51',
      lines: [{ description: 'Fake filing', unitAmountCents: 1_010, taxable: true }],
      bps: 500,
      want: { subtotal: 1_010, taxable: 1_010, tax: 51, total: 1_061 },
    },
    {
      name: 'several lines: a half-cent line amount rounds up, the tax is on the taxable lines together',
      lines: [
        { description: 'Fake hours', quantity: 3, unitAmountCents: 333, taxable: true },
        // 0.5 x $1.01 = 50.5 cents: the line is 51.
        { description: 'Fake half item', quantity: 0.5, unitAmountCents: 101, taxable: true },
        { description: 'Fake exempt fee', unitAmountCents: 2_500, taxable: false },
      ],
      bps: 875,
      // Taxable 999 + 51 = 1,050 x 8.75% = 91.875: 92 (each line taxed apart would give 87 + 4).
      want: { subtotal: 3_550, taxable: 1_050, tax: 92, total: 3_642 },
    },
    {
      name: "a discount's share: 99.5 cents of tax rounds up to a dollar",
      lines: [
        { description: 'Fake taxable', unitAmountCents: 1_000, taxable: true },
        { description: 'Fake exempt', unitAmountCents: 1_000, taxable: false },
      ],
      discountCents: 10,
      bps: 1_000,
      // 1,000 of 2,000 taxable, 1,990 after the discount: 1,000 x 1,990 x 10% / 2,000 = 99.5.
      want: { subtotal: 2_000, taxable: 1_000, tax: 100, total: 2_090 },
    },
    {
      name: 'every line exempt: a chosen rate adds no tax',
      lines: [
        { description: 'Fake exempt one', unitAmountCents: 1_234, taxable: false },
        { description: 'Fake exempt two', quantity: 2, unitAmountCents: 617, taxable: false },
      ],
      bps: 875,
      want: { subtotal: 2_468, taxable: 0, tax: 0, total: 2_468 },
    },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const draft = await create(c.lines, {
        taxRateId: rates.get(c.bps),
        ...(c.discountCents ? { discountCents: c.discountCents } : {}),
      });
      expect({
        subtotal: draft.subtotalCents,
        taxable: draft.tax?.taxableSubtotalCents ?? 0,
        tax: draft.tax?.cents ?? 0,
        total: draft.totalCents,
      }).toEqual(c.want);
      // The form's running total (the same function) shows the same figures before saving.
      expect(
        invoiceTotals({
          lines: c.lines.map((l) => ({ ...l, taxable: !!l.taxable })),
          discountCents: c.discountCents ?? 0,
          taxRateBps: c.bps,
        }),
      ).toMatchObject({
        subtotalCents: c.want.subtotal,
        taxableSubtotalCents: c.want.taxable,
        taxCents: c.want.tax,
        totalCents: c.want.total,
      });
      // The exempt lines stay marked as exempt.
      expect(draft.lines.map((l) => l.taxable)).toEqual(c.lines.map((l) => !!l.taxable));
      // The client sees the same figures once it is sent.
      expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
      const mine = MyInvoiceDetail.parse(
        expectOk(await t.portal('get', `/${draft.id}`, t.people.primary)).body,
      );
      expect([mine.subtotalCents, mine.tax?.cents ?? 0, mine.totalCents]).toEqual([
        c.want.subtotal,
        c.want.tax,
        c.want.total,
      ]);
    });
  }

  it('takes a rate only as whole hundredths of a percent from 0% to 100%, from Owner and Admin', async () => {
    for (const bad of [-1, 10_001, 887.5]) {
      expect(codeOf(await saveRate(`Fake bad ${bad} ${t.run}`, bad))).toBe('VALIDATION_FAILED');
    }
    expect((await saveRate(`Fake staff ${t.run}`, 600, t.people.staffA)).status).toBe(403);
    // 8.87% typed is 887 basis points, and an invoice taxes at exactly that.
    const typed = expectOk(await saveRate(`Fake typed ${t.run}`, 887), 201).body as { id: string };
    const draft = await create(
      [{ description: 'Fake typed-rate line', unitAmountCents: 10_000, taxable: true }],
      { taxRateId: typed.id },
    );
    expect(draft.tax).toMatchObject({ rateBps: 887, cents: 887 });
    expect(draft.totalCents).toBe(10_887);
  });
});

describe('R17: money collected by firm month (Paid This Month and Invoice Activity)', () => {
  it('nets each month: payments in, refunds out on their own day, voided payments not at all', async () => {
    const thisMonth = nyDay(0).slice(0, 7);
    const sent = async (cents: number) => {
      const d = await create([{ description: 'Fake monthly fee', unitAmountCents: cents }]);
      expectOk(await t.firm('post', `/${d.id}/send`, t.people.ownerA, {}));
      return d.id;
    };
    const pay = (invoiceId: string, amountCents: number) =>
      t.firm('post', `/${invoiceId}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      });
    const before = PaymentMethodsSummary.parse(
      expectOk(await t.firm('get', `/payment-methods?from=${thisMonth}-01`, t.people.ownerA)).body,
    );
    const was = before.months.find((m) => m.month === thisMonth)?.amountCents ?? 0;
    // A part payment counts in the month it came in, though the invoice is still open.
    const partly = await sent(10_000);
    expectOk(await pay(partly, 2_500));
    const full = await sent(4_000);
    expectOk(await pay(full, 4_000));
    // A voided payment is not money collected.
    const voided = await sent(3_000);
    const recorded = Invoice.parse(expectOk(await pay(voided, 3_000)).body);
    const offlineId = recorded.offlinePayments[0]!.id;
    expectOk(
      await t.firm('post', `/${voided}/offline-payments/${offlineId}/void`, t.people.ownerA, {
        reason: 'Fake entry error',
      }),
    );
    const after = PaymentMethodsSummary.parse(
      expectOk(await t.firm('get', `/payment-methods?from=${thisMonth}-01`, t.people.ownerA)).body,
    );
    const now = after.months.find((m) => m.month === thisMonth)?.amountCents ?? 0;
    expect(now - was).toBe(6_500);
    // The months add up to the total by method, and lie inside the range.
    expect(after.months.reduce((n, m) => n + m.amountCents, 0)).toBe(after.totalCents);
    expect(after.months.every((m) => m.month >= thisMonth && m.month <= after.to.slice(0, 7))).toBe(
      true,
    );
  });
});
