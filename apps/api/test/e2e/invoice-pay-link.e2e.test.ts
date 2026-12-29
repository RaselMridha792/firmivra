// End-to-end: Client Portal Review 3 R10 and N1, an invoice email's View or Pay link. Each email
// carries its own link; it opens that one invoice without a sign-in, pays it through the same
// checkout as the portal, and says so once it is paid or canceled. Expired, turned-off, made-up
// and other firms' links are each 410 LINK_INVALID, and nothing else of the client's opens.
import { createHash, randomBytes } from 'node:crypto';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CheckoutLink, PayLinkInvoice, RevokedPayLinks } from '@firmivra/types';
import { NOTIFY_SERVICE, type NotifyService } from '../../src/notify/notify.types.js';
import { FakeStripeGateway } from '../../src/payments/stripe/fake-stripe.js';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

// Strict: a field the contract does not name (a service, a document, a note) fails.
const Linked = z.strictObject(PayLinkInvoice.shape);
const fake = new FakeStripeGateway();
let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r10l', fake);
});
afterAll(async () => {
  await t.app.close();
});

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
let viewer = 0;
/** A new network each time, so no test meets the open route's limit. */
const from = () => `10.${20 + (++viewer >> 8)}.${viewer & 255}.7`;

/** Runs `work` and gives the View or Pay links its emails carried, newest last. */
async function linksOf(work: () => Promise<unknown>) {
  const spy = vi.spyOn(t.app.get<NotifyService>(NOTIFY_SERVICE), 'send');
  try {
    await work();
    return spy.mock.calls.map(([m]) => {
      const data = m.data as { link: string; secureLink?: string; secureLinkExpiresAt?: Date };
      return { to: m.to, ...data, token: data.secureLink?.split('#token=')[1] ?? '' };
    });
  } finally {
    spy.mockRestore();
  }
}

/** An invoice sent to a client of firm A, and the link in its email. */
async function sent(clientId = t.ids.one, extra: object = {}) {
  const draft = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Tax return', unitAmountCents: 12_345 }],
        dueOn: nyDay(30),
        internalNote: 'For the firm only',
        ...extra,
      }),
    ).body,
  );
  const [mail, ...rest] = await linksOf(async () =>
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {})),
  );
  expect(rest).toEqual([]);
  return { id: draft.id, number: draft.number, mail: mail!, token: mail!.token };
}

const route = (path: string, slug = t.ids.slugA) => `/api/v1/portal/${slug}/pay-link${path}`;
const open = (token: string, slug?: string) =>
  request(t.app.getHttpServer())
    .post(route('/open', slug))
    .set('x-forwarded-for', from())
    .set('sec-fetch-site', 'same-origin')
    .send({ token });
const cookieOf = (res: Response) =>
  (res.headers['set-cookie'] as unknown as string[] | undefined)?.[0] ?? '';
const get = (id: string, cookie: string, slug?: string) =>
  request(t.app.getHttpServer())
    .get(route(`/${id}`, slug))
    .set('cookie', cookie.split(';')[0]!);
const pay = (id: string, cookie: string, body: object = {}) =>
  request(t.app.getHttpServer())
    .post(route(`/${id}/checkout`))
    .set('cookie', cookie.split(';')[0]!)
    .set('sec-fetch-site', 'same-origin')
    .send(body);
const ended = (res: Response) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([410, 'LINK_INVALID']);
const revoke = (id: string, who = t.people.ownerA, businessId?: string) =>
  t.firm('post', `/${id}/pay-links/revoke`, who, {}, businessId);

describe('the link in an invoice’s email', () => {
  it('opens that one invoice signed out, and only its hash is kept', async () => {
    const invoice = await sent();
    const portal = process.env.PORTAL_BASE_URL!.replace(/\/$/, '');
    expect(invoice.mail.to).toBe(t.people.primary.email);
    expect(invoice.mail.secureLink).toBe(`${portal}/${t.ids.slugA}/pay#token=${invoice.token}`);
    expect(invoice.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The portal's own link stays, apart.
    expect(invoice.mail.link).toContain(`/${t.ids.slugA}/invoices`);

    const rows = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoicePayLink.findMany({ where: { invoiceId: invoice.id } }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hash(invoice.token));
    const days = (rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
    expect(invoice.mail.secureLinkExpiresAt).toEqual(rows[0]!.expiresAt);

    const res = await open(invoice.token);
    const shown = Linked.parse(expectOk(res).body);
    expect(shown).toMatchObject({
      id: invoice.id,
      number: invoice.number,
      status: 'PENDING',
      balanceDueCents: 12_345,
      canPay: true,
    });
    expect(JSON.stringify(res.body)).not.toContain('For the firm only');
    const cookie = cookieOf(res);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain(`Path=/api/v1/portal/${t.ids.slugA}/pay-link/${invoice.id}`);
    expect(cookie).not.toContain(invoice.token);
    // A reload reads it from the cookie.
    expect(Linked.parse(expectOk(await get(invoice.id, cookie)).body).id).toBe(invoice.id);

    // Audited with ids only, and nowhere is the token kept.
    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: {
          entityId: invoice.id,
          action: { in: ['invoice.pay_link_opened', 'my_invoice.viewed'] },
        },
        select: { action: true, metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audit).toEqual([
      { action: 'invoice.pay_link_opened', metadata: { payLinkId: rows[0]!.id } },
      { action: 'my_invoice.viewed', metadata: { payLinkId: rows[0]!.id } },
    ]);
    const outbox = await t.inScope(t.ids.firmA, (tx) =>
      tx.notification.findMany({ where: { entityId: invoice.id } }),
    );
    expect(JSON.stringify(outbox)).not.toContain(invoice.token);
  });

  it('is new in each email; an earlier one keeps working', async () => {
    const invoice = await sent();
    const [again] = await linksOf(async () =>
      expectOk(await t.firm('post', `/${invoice.id}/resend`, t.people.ownerA, {})),
    );
    expect(again!.token).not.toBe(invoice.token);
    for (const token of [invoice.token, again!.token]) {
      expect(Linked.parse(expectOk(await open(token)).body).id).toBe(invoice.id);
    }
  });

  it('is no portal session: it opens no other invoice and no other route', async () => {
    const [one, other] = [await sent(), await sent()];
    const cookie = cookieOf(await open(one.token));
    ended(await get(other.id, cookie));
    ended(await pay(other.id, cookie));
    const list = await request(t.app.getHttpServer())
      .get(`/api/v1/portal/${t.ids.slugA}/me/invoices`)
      .set('cookie', cookie.split(';')[0]!);
    expect(list.status).toBe(401);
  });
});

describe('paying through the link', () => {
  it('starts the balance’s checkout and comes back to the link’s page', async () => {
    const invoice = await sent();
    const cookie = cookieOf(await open(invoice.token));
    const link = CheckoutLink.parse(expectOk(await pay(invoice.id, cookie)).body);
    expect(new URL(link.url).host).toBe('checkout.stripe.com');
    const back = `${process.env.PORTAL_BASE_URL!.replace(/\/$/, '')}/${t.ids.slugA}/pay`;
    const params = fake.calls.filter((c) => c.method === 'createCheckoutSession').at(-1);
    expect(params).toMatchObject({
      accountId: `acct_${t.run}A`,
      params: {
        invoiceId: invoice.id,
        amountCents: 12_345,
        successUrl: `${back}?checkout=success&invoice=${invoice.id}`,
        cancelUrl: `${back}?checkout=canceled&invoice=${invoice.id}`,
      },
    });
    // A second click is the same checkout; the amount is never the browser's.
    expect(CheckoutLink.parse(expectOk(await pay(invoice.id, cookie)).body).url).toBe(link.url);
    expect((await pay(invoice.id, cookie, { amountCents: 1 })).status).toBe(400);

    // The signed-in client's own Pay Now comes back to the portal: a new checkout, the old ended.
    const portal = CheckoutLink.parse(
      expectOk(await t.portal('post', `/${invoice.id}/checkout`, t.people.primary, {})).body,
    );
    expect(portal.url).not.toBe(link.url);
    const payments = await t.inScope(t.ids.firmA, (tx) =>
      tx.payment.findMany({
        where: { invoiceId: invoice.id },
        orderBy: { createdAt: 'asc' },
        select: { status: true },
      }),
    );
    expect(payments).toEqual([{ status: 'FAILED' }, { status: 'PENDING' }]);
    const audits = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.count({ where: { entityId: invoice.id, action: 'invoice.checkout_started' } }),
    );
    expect(audits).toBe(3);
  });

  it('N1: a paid invoice opens as paid with its receipt and takes no payment', async () => {
    const invoice = await sent();
    expectOk(
      await t.firm('post', `/${invoice.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: 12_345,
        receivedOn: nyDay(0),
        idempotencyKey: crypto.randomUUID(),
      }),
    );
    const res = await open(invoice.token);
    const shown = Linked.parse(expectOk(res).body);
    expect(shown).toMatchObject({ status: 'PAID', balanceDueCents: 0, canPay: false });
    expect(shown.offlinePayments).toHaveLength(1);
    const refused = await pay(invoice.id, cookieOf(res));
    expect([refused.status, codeOf(refused)]).toEqual([409, 'NOT_PAYABLE']);
  });

  it('a canceled invoice opens as canceled and takes no payment', async () => {
    const invoice = await sent();
    expectOk(
      await t.firm('post', `/${invoice.id}/cancel`, t.people.ownerA, { reason: 'By mistake' }),
    );
    const res = await open(invoice.token);
    const shown = Linked.parse(expectOk(res).body);
    expect(shown).toMatchObject({ status: 'CANCELED', canPay: false });
    // Why it was canceled is the firm's.
    expect(JSON.stringify(res.body)).not.toContain('By mistake');
    const refused = await pay(invoice.id, cookieOf(res));
    expect([refused.status, codeOf(refused)]).toEqual([409, 'NOT_PAYABLE']);
  });
});

describe('N1: a link that no longer works', () => {
  it('expired: 410, and so is the page it had opened', async () => {
    const invoice = await sent();
    const token = randomBytes(32).toString('base64url');
    // A link's expiry never changes, so this one is made to end in a moment.
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoicePayLink.create({
        data: {
          businessId: t.ids.firmA,
          invoiceId: invoice.id,
          tokenHash: hash(token),
          expiresAt: new Date(Date.now() + 3_000),
        },
      }),
    );
    const cookie = cookieOf(await open(token));
    expect(cookie).not.toBe('');
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    ended(await open(token));
    ended(await get(invoice.id, cookie));
    ended(await pay(invoice.id, cookie));
  });

  it('turned off by the Owner or Admin: every link of that invoice, once; Resend gives a new one', async () => {
    const [invoice, untouched] = [await sent(), await sent()];
    const cookie = cookieOf(await open(invoice.token));
    const refused = await revoke(invoice.id, t.people.staffA);
    expect([refused.status, codeOf(refused)]).toEqual([403, 'FORBIDDEN']);
    // Another firm's Owner never reaches it.
    const other = await revoke(invoice.id, t.people.ownerB, t.ids.firmB);
    expect([other.status, codeOf(other)]).toEqual([404, 'NOT_FOUND']);
    expectOk(await open(invoice.token));

    expect(RevokedPayLinks.parse(expectOk(await revoke(invoice.id, t.people.adminA)).body)).toEqual(
      {
        revoked: 1,
      },
    );
    expect(expectOk(await revoke(invoice.id)).body).toEqual({ revoked: 0 });
    ended(await open(invoice.token));
    ended(await get(invoice.id, cookie));
    ended(await pay(invoice.id, cookie));
    expectOk(await open(untouched.token));
    const [row] = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoicePayLink.findMany({ where: { invoiceId: invoice.id } }),
    );
    expect(row!.revokedByUserId).toBe(t.people.adminA.id);
    const audits = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.count({ where: { entityId: invoice.id, action: 'invoice.pay_links_revoked' } }),
    );
    expect(audits).toBe(1);

    const [again] = await linksOf(async () =>
      expectOk(await t.firm('post', `/${invoice.id}/resend`, t.people.ownerA, {})),
    );
    expectOk(await open(again!.token));
  });

  it('made up, not a token, at another firm, or without its cookie', async () => {
    const invoice = await sent();
    ended(await open(randomBytes(32).toString('base64url')));
    ended(await open(invoice.token, t.ids.slugB));
    const bad = await open('short');
    expect([bad.status, codeOf(bad)]).toEqual([400, 'VALIDATION_FAILED']);
    const cookie = cookieOf(await open(invoice.token));
    ended(await get(invoice.id, ''));
    ended(await get(invoice.id, `fv_pl_${t.ids.slugA}=made-up`));
    ended(
      await get(
        invoice.id,
        cookie.replace(`fv_pl_${t.ids.slugA}`, `fv_pl_${t.ids.slugB}`),
        t.ids.slugB,
      ),
    );
  });

  it('while the client’s portal is locked, and no email carries one then', async () => {
    const invoice = await sent(t.ids.two);
    const cookie = cookieOf(await open(invoice.token));
    const lock = await t.inScope(t.ids.firmA, (tx) =>
      tx.clientPortalLock.create({
        data: {
          businessId: t.ids.firmA,
          clientId: t.ids.two,
          lockedByUserId: t.people.ownerA.id,
        },
      }),
    );
    ended(await open(invoice.token));
    ended(await pay(invoice.id, cookie));
    const mails = await linksOf(async () =>
      expectOk(await t.firm('post', `/${invoice.id}/resend`, t.people.ownerA, {})),
    );
    expect(mails.every((m) => m.secureLink === undefined)).toBe(true);
    await t.inScope(t.ids.firmA, (tx) => tx.clientPortalLock.delete({ where: { id: lock.id } }));
    expectOk(await open(invoice.token));
  });

  it('a page on another site cannot start a payment with its cookie', async () => {
    const invoice = await sent();
    const cookie = cookieOf(await open(invoice.token));
    const res = await request(t.app.getHttpServer())
      .post(route(`/${invoice.id}/checkout`))
      .set('cookie', cookie.split(';')[0]!)
      .set('origin', 'https://evil.example')
      .send({});
    expect([res.status, codeOf(res)]).toEqual([403, 'ORIGIN_NOT_ALLOWED']);
    // Nor a server relaying it without either header.
    const relayed = await request(t.app.getHttpServer())
      .post(route(`/${invoice.id}/checkout`))
      .set('cookie', cookie.split(';')[0]!)
      .send({});
    expect([relayed.status, codeOf(relayed)]).toEqual([403, 'ORIGIN_NOT_ALLOWED']);
  });
});
