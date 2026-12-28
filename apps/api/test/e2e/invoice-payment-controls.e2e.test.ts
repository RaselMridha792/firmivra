// End-to-end: Invoices Review 3 R18, payment controls and access on real invoices. A recorded
// payment must be at least a cent and never more than the balance; a paid invoice can no longer
// be edited, paid again or canceled, and a voided payment reopens it. Recording, voiding,
// canceling, archiving, deleting and restoring are the Owner's and Admins' only, and each leaves
// an audit entry naming who did it. A client reaches only their own invoices and attached files;
// All Payments' total follows its search. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaymentPage } from '@firmivra/types';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r18');
});
afterAll(async () => {
  await t.app.close();
});

const create = async (cents = 10_000, clientId = t.ids.one) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Fake R18 service', unitAmountCents: cents }],
        dueOn: nyDay(30),
      }),
    ).body,
  );
const sent = async (cents = 10_000, clientId = t.ids.one) => {
  const d = await create(cents, clientId);
  expectOk(await t.firm('post', `/${d.id}/send`, t.people.ownerA, {}));
  return d;
};
const pay = (invoiceId: string, amountCents: number, who = t.people.ownerA) =>
  t.firm('post', `/${invoiceId}/offline-payments`, who, {
    method: 'CASH',
    amountCents,
    receivedOn: nyDay(0),
    idempotencyKey: randomUUID(),
  });
/** The audit entries of one invoice: action and who did it, oldest first. */
const audited = (invoiceId: string) =>
  t.inScope(t.ids.firmA, async (tx) =>
    (
      await tx.auditLog.findMany({
        where: { businessId: t.ids.firmA, entityType: 'invoice', entityId: invoiceId },
        orderBy: { createdAt: 'asc' },
        select: { action: true, actorUserId: true },
      })
    ).map((a) => [a.action, a.actorUserId] as const),
  );

describe('R18: zero, negative and overpayment', () => {
  it('records a payment of at least a cent and never more than the balance', async () => {
    const inv = await sent(10_000);
    for (const bad of [0, -500, 10.5]) {
      expect(codeOf(await pay(inv.id, bad)), String(bad)).toBe('VALIDATION_FAILED');
    }
    expect(codeOf(await pay(inv.id, 10_001))).toBe('AMOUNT_TOO_LARGE');
    const part = Invoice.parse(expectOk(await pay(inv.id, 4_000)).body);
    expect([part.status, part.balanceDueCents]).toEqual(['OPEN', 6_000]);
    // The rest only: a cent over what is left is refused.
    expect(codeOf(await pay(inv.id, 6_001))).toBe('AMOUNT_TOO_LARGE');
    const paid = Invoice.parse(expectOk(await pay(inv.id, 6_000)).body);
    expect([paid.status, paid.balanceDueCents, paid.amountPaidCents]).toEqual(['PAID', 0, 10_000]);
    // Nothing more once paid.
    expect(codeOf(await pay(inv.id, 1))).toBe('NOT_OPEN');
  });

  it('a draft takes no payment', async () => {
    const draft = await create();
    expect(codeOf(await pay(draft.id, 1_000))).toBe('NOT_OPEN');
  });
});

describe('R18: restricted edits on paid and part-paid invoices', () => {
  it('keeps a paid invoice final until a voided payment reopens it', async () => {
    const inv = await sent(5_000);
    const paid = Invoice.parse(expectOk(await pay(inv.id, 5_000)).body);
    const edit = {
      lines: [{ description: 'Fake changed after payment', unitAmountCents: 1 }],
      dueOn: nyDay(30),
    };
    expect((await t.firm('put', `/${inv.id}`, t.people.ownerA, edit)).status).toBe(409);
    expect(
      (await t.firm('post', `/${inv.id}/cancel`, t.people.ownerA, { reason: 'Fake' })).status,
    ).toBe(409);
    // A paid invoice is never deleted.
    expect(codeOf(await t.firm('delete', `/${inv.id}`, t.people.ownerA))).toBe('NOT_DELETABLE');
    const reopened = Invoice.parse(
      expectOk(
        await t.firm(
          'post',
          `/${inv.id}/offline-payments/${paid.offlinePayments[0]!.id}/void`,
          t.people.ownerA,
          { reason: 'Fake: recorded on the wrong invoice' },
        ),
      ).body,
    );
    expect([reopened.status, reopened.balanceDueCents]).toEqual(['OPEN', 5_000]);
    expect(reopened.lines.map((l) => l.description)).toEqual(['Fake R18 service']);
  });

  it('a part-paid invoice keeps its amounts and cannot be canceled', async () => {
    const inv = await sent(8_000);
    expectOk(await pay(inv.id, 1_000));
    expect(
      codeOf(await t.firm('post', `/${inv.id}/cancel`, t.people.ownerA, { reason: 'Fake' })),
    ).toBe('HAS_PAYMENTS');
    const read = Invoice.parse(expectOk(await t.firm('get', `/${inv.id}`, t.people.ownerA)).body);
    expect([read.totalCents, read.balanceDueCents]).toEqual([8_000, 7_000]);
  });
});

describe('R18: who may change money, and the audit of it', () => {
  it('Staff read their clients’ invoices but change nothing', async () => {
    const inv = await sent(3_000);
    const draft = await create();
    expectOk(await t.firm('get', `/${inv.id}`, t.people.staffA));
    for (const [method, path, body] of [
      [
        'post',
        `/${inv.id}/offline-payments`,
        { method: 'CASH', amountCents: 100, receivedOn: nyDay(0), idempotencyKey: randomUUID() },
      ],
      ['post', `/${inv.id}/cancel`, { reason: 'Fake' }],
      ['post', `/${draft.id}/archive`, undefined],
      ['delete', `/${draft.id}`, undefined],
      ['post', `/${draft.id}/restore`, undefined],
      [
        'put',
        `/${draft.id}`,
        { lines: [{ description: 'Fake', unitAmountCents: 1 }], dueOn: nyDay(30) },
      ],
      ['post', `/${draft.id}/send`, {}],
    ] as const) {
      expect((await t.firm(method, path, t.people.staffA, body)).status, path).toBe(403);
    }
    // Nothing changed.
    const after = Invoice.parse(expectOk(await t.firm('get', `/${inv.id}`, t.people.ownerA)).body);
    expect([after.status, after.amountPaidCents]).toEqual(['OPEN', 0]);
  });

  it('audits a manual payment, its void, a cancellation, an archive, a delete and a restore by name', async () => {
    const inv = await sent(2_000);
    const paid = Invoice.parse(expectOk(await pay(inv.id, 2_000, t.people.adminA)).body);
    expectOk(
      await t.firm(
        'post',
        `/${inv.id}/offline-payments/${paid.offlinePayments[0]!.id}/void`,
        t.people.ownerA,
        { reason: 'Fake: bounced check' },
      ),
    );
    expectOk(await t.firm('post', `/${inv.id}/cancel`, t.people.adminA, { reason: 'Fake' }));
    const draft = await create();
    expectOk(await t.firm('post', `/${draft.id}/archive`, t.people.ownerA));
    expectOk(await t.firm('post', `/${draft.id}/restore`, t.people.adminA));
    expectOk(await t.firm('delete', `/${draft.id}`, t.people.ownerA));

    const money = (await audited(inv.id)).filter(([a]) =>
      [
        'invoice.offline_payment_recorded',
        'invoice.offline_payment_voided',
        'invoice.canceled',
      ].includes(a),
    );
    expect(money).toEqual([
      ['invoice.offline_payment_recorded', t.people.adminA.id],
      ['invoice.offline_payment_voided', t.people.ownerA.id],
      ['invoice.canceled', t.people.adminA.id],
    ]);
    const kept = (await audited(draft.id)).filter(([a]) =>
      ['invoice.archived', 'invoice.restored', 'invoice.deleted'].includes(a),
    );
    expect(kept).toEqual([
      ['invoice.archived', t.people.ownerA.id],
      ['invoice.restored', t.people.adminA.id],
      ['invoice.deleted', t.people.ownerA.id],
    ]);
    // Archived, never removed: the deleted draft is still there for the firm's records.
    const gone = Invoice.parse(expectOk(await t.firm('get', `/${draft.id}`, t.people.ownerA)).body);
    expect(gone.archivedAt).not.toBeNull();
  });
});

describe('R18: client-linked actions and totals', () => {
  it("a client reaches only their own invoices: another client's is not found, and cannot be paid", async () => {
    const mine = await sent(1_500, t.ids.one);
    const theirs = await sent(1_500, t.ids.two);
    expectOk(await t.portal('get', `/${mine.id}`, t.people.primary));
    expect((await t.portal('get', `/${theirs.id}`, t.people.primary)).status).toBe(404);
    expect((await t.portal('get', `/${theirs.id}/pdf`, t.people.primary)).status).toBe(404);
    expect((await t.portal('post', `/${theirs.id}/checkout`, t.people.primary, {})).status).toBe(
      404,
    );
    // Another firm's people never reach it.
    expect(
      (await t.firm('get', `/${mine.id}`, t.people.ownerB, undefined, t.ids.firmB)).status,
    ).toBe(404);
  });

  it("All Payments' total is the money of the rows the search finds", async () => {
    const a = await sent(1_100, t.ids.one);
    const b = await sent(2_200, t.ids.two);
    expectOk(await pay(a.id, 1_100));
    expectOk(await pay(b.id, 2_200));
    const page = async (search: string) =>
      PaymentPage.parse(
        expectOk(
          await t.firm(
            'get',
            `/payments?from=${nyDay(0)}&to=${nyDay(0)}&search=${encodeURIComponent(search)}`,
            t.people.ownerA,
          ),
        ).body,
      );
    const one = await page(a.number);
    expect(one.items.map((r) => r.invoice.number)).toEqual([a.number]);
    expect(one.receivedCents).toBe(1_100);
    const both = await page(t.run);
    expect(both.receivedCents).toBe(
      both.items.reduce((n, r) => n + (r.status === 'VOIDED' ? 0 : r.amountCents), 0),
    );
  });
});
