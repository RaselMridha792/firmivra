// End-to-end: Invoices Review 3 R14, client-only payment links. The Payment Link Generator's link
// is the invoice's address in the firm's portal (/{firmSlug}/invoices/{id}); everything behind it
// is the portal API below. Proven here: the link opens the invoice, its PDF and Pay Now only for
// the signed-in logins of the invoice's own client; another client of the same firm, a client of
// another firm, a disabled login and a signed-out visitor learn nothing about it (not even its
// number or amount); and a canceled, paid or expired link shows its state without taking a payment.
// Against the fake Stripe; synthetic data only.
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CheckoutLink, MyInvoiceDetail } from '@firmivra/types';
import { FakeStripeGateway } from '../../src/payments/stripe/fake-stripe.js';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

const Link = z.strictObject(CheckoutLink.shape);
const fake = new FakeStripeGateway();
let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r14', fake);
});
afterAll(async () => {
  await t.app.close();
});

/** A sent invoice for client one, the way the firm sends it (the link is made for these). */
const sent = async (cents = 43_210) => {
  const draft = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: 'Quarterly review (fake R14)', unitAmountCents: cents }],
        dueOn: nyDay(30),
      }),
    ).body,
  );
  return Invoice.parse(
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {})).body,
  );
};

/** Everything the link leads to, for one visitor. */
const behindLink = (id: string, who: { email: string }, slug?: string) =>
  Promise.all([
    t.portal('get', `/${id}`, who, undefined, slug),
    t.portal('get', `/${id}/pdf`, who, undefined, slug),
    t.portal('post', `/${id}/checkout`, who, {}, slug),
  ]);
const signedOut = (id: string) =>
  Promise.all([
    request(t.app.getHttpServer()).get(`/api/v1/portal/${t.ids.slugA}/me/invoices/${id}`),
    request(t.app.getHttpServer()).get(`/api/v1/portal/${t.ids.slugA}/me/invoices/${id}/pdf`),
    request(t.app.getHttpServer())
      .post(`/api/v1/portal/${t.ids.slugA}/me/invoices/${id}/checkout`)
      .send({}),
  ]);
/** Nothing of the invoice is in the answer: no number, no amount, no description. */
const tellsNothing = (res: Response, invoice: { number: string; id: string }) => {
  const text = JSON.stringify(res.body ?? {}) + (res.text ?? '');
  expect(text).not.toContain(invoice.number);
  expect(text).not.toContain('Quarterly review');
  expect(text).not.toContain('43210');
  expect(text).not.toContain('432.10');
};
const pendingOf = (invoiceId: string) =>
  t.inScope(t.ids.firmA, (tx) => tx.payment.findMany({ where: { invoiceId } }));

describe('R14: a payment link opens only for the intended client', () => {
  it("opens the invoice, its PDF and Pay Now for the client's own logins", async () => {
    const invoice = await sent();
    for (const who of [t.people.primary, t.people.spouse]) {
      const [detail, pdf] = await Promise.all([
        t.portal('get', `/${invoice.id}`, who),
        t.portal('get', `/${invoice.id}/pdf`, who),
      ]);
      const mine = MyInvoiceDetail.parse(expectOk(detail).body);
      expect(mine).toMatchObject({
        id: invoice.id,
        number: invoice.number,
        status: 'PENDING',
        balanceDueCents: 43_210,
        canPay: true,
      });
      expect(expectOk(pdf).status).toBe(200);
    }
    const link = Link.parse(
      expectOk(await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {})).body,
    );
    expect(new URL(link.url).host).toBe('checkout.stripe.com');
  });

  it('tells another client of the same firm nothing, and starts no payment for them', async () => {
    const invoice = await sent();
    const before = fake.calls.length;
    for (const res of await behindLink(invoice.id, t.people.other)) {
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
      tellsNothing(res, invoice);
    }
    expect(fake.calls.length).toBe(before);
    expect(await pendingOf(invoice.id)).toEqual([]);
    // The invoice is not in that client's list either.
    const list = expectOk(await t.portal('get', '', t.people.other)).body as {
      items: { id: string }[];
    };
    expect(list.items.map((i) => i.id)).not.toContain(invoice.id);
  });

  it("tells a client of another firm nothing, on either firm's address", async () => {
    const invoice = await sent();
    for (const res of [
      ...(await behindLink(invoice.id, t.people.clientB)),
      ...(await behindLink(invoice.id, t.people.clientB, t.ids.slugB)),
    ]) {
      expect(res.status).not.toBe(200);
      expect([403, 404]).toContain(res.status);
      tellsNothing(res, invoice);
    }
    expect(await pendingOf(invoice.id)).toEqual([]);
  });

  it('tells a signed-out visitor nothing: sign in first', async () => {
    const invoice = await sent();
    for (const res of await signedOut(invoice.id)) {
      expect(res.status).toBe(401);
      tellsNothing(res, invoice);
    }
    expect(await pendingOf(invoice.id)).toEqual([]);
  });

  it('stops opening for a login the firm disabled, and opens again when it is active', async () => {
    const invoice = await sent();
    const setStatus = (status: 'DISABLED' | 'ACTIVE') =>
      t.inScope(t.ids.firmA, (tx) =>
        tx.clientAccount.updateMany({
          where: { businessId: t.ids.firmA, userId: t.people.spouse.id },
          data: { status },
        }),
      );
    await setStatus('DISABLED');
    try {
      for (const res of await behindLink(invoice.id, t.people.spouse)) {
        expect([401, 403, 404]).toContain(res.status);
        tellsNothing(res, invoice);
      }
    } finally {
      await setStatus('ACTIVE');
    }
    expect(expectOk(await t.portal('get', `/${invoice.id}`, t.people.spouse)).status).toBe(200);
  });
});

describe('R14: a canceled, paid or expired link takes no payment', () => {
  it('shows a canceled invoice as Canceled, with no Pay Now, and refuses a checkout', async () => {
    const invoice = await sent();
    // The client had opened Pay Now before the firm canceled: that checkout is expired.
    expectOk(await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {}));
    const [open] = await pendingOf(invoice.id);
    expectOk(
      await t.firm('post', `/${invoice.id}/cancel`, t.people.ownerA, { reason: 'Billed twice' }),
    );
    expect(fake.sessions.get(open!.processorRef)!.status).toBe('expired');
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${invoice.id}`, t.people.primary)).body,
    );
    expect([mine.status, mine.canPay]).toEqual(['CANCELED', false]);
    const pay = await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {});
    expect([pay.status, codeOf(pay)]).toEqual([409, 'NOT_PAYABLE']);
    expect((await pendingOf(invoice.id)).map((p) => p.status)).toEqual(['FAILED']);
  });

  it('shows a paid invoice as Paid with nothing to pay, and refuses a checkout', async () => {
    const invoice = await sent(10_000);
    expectOk(
      await t.firm('post', `/${invoice.id}/offline-payments`, t.people.ownerA, {
        method: 'CHECK',
        reference: 'R14-1001',
        amountCents: 10_000,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      }),
    );
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${invoice.id}`, t.people.primary)).body,
    );
    expect([mine.status, mine.canPay, mine.balanceDueCents]).toEqual(['PAID', false, 0]);
    const before = fake.calls.length;
    const pay = await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {});
    expect([pay.status, codeOf(pay)]).toEqual([409, 'NOT_PAYABLE']);
    expect(fake.calls.length).toBe(before);
    expect(await pendingOf(invoice.id)).toEqual([]);
  });

  it('never reuses a checkout that expired: the next Pay Now is a new one, the old one counts for nothing', async () => {
    const invoice = await sent();
    const first = Link.parse(
      expectOk(await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {})).body,
    );
    const [old] = await pendingOf(invoice.id);
    fake.setSession(old!.processorRef, { expiresAt: new Date(Date.now() + 60_000) });
    const next = Link.parse(
      expectOk(await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {})).body,
    );
    expect(next.url).not.toBe(first.url);
    expect(fake.sessions.get(old!.processorRef)!.status).toBe('expired');
    const rows = await pendingOf(invoice.id);
    expect(rows.map((p) => p.status).sort()).toEqual(['FAILED', 'PENDING']);
    // Nothing was paid: the client still owes the whole balance.
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${invoice.id}`, t.people.primary)).body,
    );
    expect([mine.status, mine.balanceDueCents]).toEqual(['PENDING', 43_210]);
  });
});
