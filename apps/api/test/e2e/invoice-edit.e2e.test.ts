// End-to-end: Invoices Review 2 I-N06, Edit on a scheduled or sent-unpaid invoice (PUT
// /business/invoices/{id}), on the same number, with a reason kept in the audit and the history.
// A sent one: the client's open Pay Now page is ended first and the next one charges the new
// total; the update goes to the client by default. With money on it, or paid or canceled, 409.
// Against the fake Stripe; synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvoiceHistory } from '@firmivra/types';
import { FakeStripeGateway } from '../../src/payments/stripe/fake-stripe.js';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

const fake = new FakeStripeGateway();
let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r1ie', fake);
});
afterAll(async () => {
  await t.app.close();
});

const lines = (unitAmountCents: number) => [{ description: 'Fake bookkeeping', unitAmountCents }];
async function create(extra: object = {}) {
  return Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: lines(12_345),
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );
}
async function send(id: string) {
  return Invoice.parse(expectOk(await t.firm('post', `/${id}/send`, t.people.ownerA, {})).body);
}
const edit = (id: string, body: object) => t.firm('put', `/${id}`, t.people.ownerA, body);
const pay = (id: string) => t.portal('post', `/${id}/checkout`, t.people.primary, {});
const paymentsOf = (invoiceId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.payment.findMany({ where: { invoiceId }, orderBy: { createdAt: 'asc' } }),
  );
const audits = (id: string, action: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.auditLog.findMany({
      where: { entityId: id, action },
      select: { metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
const history = async (id: string) =>
  InvoiceHistory.parse(expectOk(await t.firm('get', `/${id}/history`, t.people.ownerA)).body).items;
const refused = async (
  res: Promise<{ status: number; body: unknown }>,
  status: number,
  code: string,
) => {
  const r = await res;
  expect([r.status, codeOf(r as never)], JSON.stringify(r.body)).toEqual([status, code]);
  return r;
};

describe('Edit a scheduled invoice (I-N06)', () => {
  it('needs a reason, keeps its number, and the reason and amounts go in the audit and history', async () => {
    const s = await send((await create({ scheduledFor: nyDay(5), dueOn: nyDay(20) })).id);
    expect(s.status).toBe('SCHEDULED');
    const body = { lines: lines(25_000), dueOn: nyDay(20), scheduledFor: nyDay(5) };
    const missing = await refused(edit(s.id, body), 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(missing.body)).toContain('reason');
    const edited = Invoice.parse(
      expectOk(await edit(s.id, { ...body, reason: 'Client asked for the full year (fake)' })).body,
    );
    expect(edited).toMatchObject({ status: 'SCHEDULED', number: s.number, totalCents: 25_000 });
    expect((await audits(s.id, 'invoice.updated')).at(-1)?.metadata).toMatchObject({
      status: 'SCHEDULED',
      reason: 'Client asked for the full year (fake)',
      changed: { totalCents: { from: 12_345, to: 25_000 } },
    });
    expect((await history(s.id))[0]).toMatchObject({
      type: 'ACTIVITY_LOGGED',
      body: 'Invoice edited (total $123.45 to $250.00): Client asked for the full year (fake)',
    });
  });
});

describe('Edit a scheduled invoice down to $0', () => {
  it('is refused and changes nothing, so its day never finds an invoice that cannot open', async () => {
    const s = await send((await create({ scheduledFor: nyDay(5), dueOn: nyDay(20) })).id);
    const res = await refused(
      edit(s.id, {
        lines: lines(5_000),
        discountCents: 5_000,
        dueOn: nyDay(20),
        scheduledFor: nyDay(5),
        reason: 'Fake: waived',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(JSON.stringify(res.body)).toContain('A scheduled invoice must leave something to pay');
    const kept = Invoice.parse(expectOk(await t.firm('get', `/${s.id}`, t.people.ownerA)).body);
    expect(kept).toMatchObject({ status: 'SCHEDULED', totalCents: 12_345, discountCents: 0 });
  });
});

describe('Edit a sent invoice with nothing paid (I-N06)', () => {
  it("keeps the issued invoice's legal issuer when its service changes entity before correction", async () => {
    const entities = await t.inScope(t.ids.firmA, async (tx) => {
      const original = await tx.businessEntity.create({
        data: { businessId: t.ids.firmA, legalName: `Fake original issuer ${t.ids.firmA}` },
      });
      const replacement = await tx.businessEntity.create({
        data: { businessId: t.ids.firmA, legalName: `Fake replacement issuer ${t.ids.firmA}` },
      });
      const engagement = await tx.engagement.findFirstOrThrow({
        where: { businessId: t.ids.firmA, id: t.ids.engagementOne },
        select: { serviceId: true },
      });
      await tx.service.update({
        where: { businessId_id: { businessId: t.ids.firmA, id: engagement.serviceId } },
        data: { entityId: original.id },
      });
      return { original, replacement, serviceId: engagement.serviceId };
    });
    const issued = await send((await create({ engagementId: t.ids.engagementOne })).id);
    expect(issued.issuer?.legalName).toBe(entities.original.legalName);

    await t.inScope(t.ids.firmA, (tx) =>
      tx.service.update({
        where: {
          businessId_id: { businessId: t.ids.firmA, id: entities.serviceId },
        },
        data: { entityId: entities.replacement.id },
      }),
    );
    const corrected = Invoice.parse(
      expectOk(
        await edit(issued.id, {
          engagementId: t.ids.engagementOne,
          lines: lines(15_000),
          dueOn: nyDay(30),
          reason: 'Fake due date correction',
        }),
      ).body,
    );
    expect(corrected.issuer?.legalName).toBe(entities.original.legalName);
    const stored = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoice.findUniqueOrThrow({
        where: { businessId_id: { businessId: t.ids.firmA, id: issued.id } },
        select: { entityId: true },
      }),
    );
    expect(stored.entityId).toBe(entities.original.id);
    await expect(
      t.inScope(t.ids.firmA, (tx) =>
        tx.invoice.update({
          where: { businessId_id: { businessId: t.ids.firmA, id: issued.id } },
          data: { entityId: entities.replacement.id },
        }),
      ),
    ).rejects.toThrow('legal issuer');
  });

  it('ends the open Pay Now page, keeps the number, sends the update, and the next page charges the new total', async () => {
    const o = await send((await create()).id);
    expect(o.status).toBe('OPEN');
    // The client opened the pay page: a checkout for the old amount.
    expectOk(await pay(o.id));
    const [old] = await paymentsOf(o.id);
    expect(old).toMatchObject({ status: 'PENDING', amountCents: 12_345 });

    const body = { lines: lines(20_000), dueOn: nyDay(30) };
    await refused(edit(o.id, body), 400, 'VALIDATION_FAILED');
    await refused(
      edit(o.id, { ...body, scheduledFor: nyDay(3), reason: 'x' }),
      409,
      'NOT_CORRECTABLE',
    );
    // A correction leaves something to pay.
    await refused(
      edit(o.id, { lines: lines(5_000), discountCents: 5_000, dueOn: nyDay(30), reason: 'x' }),
      400,
      'VALIDATION_FAILED',
    );
    const edited = Invoice.parse(
      expectOk(await edit(o.id, { ...body, reason: 'Wrong rate billed (fake)' })).body,
    );
    expect(edited).toMatchObject({ status: 'OPEN', number: o.number, totalCents: 20_000 });
    // The old checkout is ended at Stripe and its payment marked expired.
    expect(fake.sessions.get(old!.processorRef)!.status).toBe('expired');
    expect((await paymentsOf(o.id))[0]).toMatchObject({
      status: 'FAILED',
      failureCode: 'checkout_expired',
    });
    // The update went to the client (the usual invoice email), and the audit and history say why.
    expect(await audits(o.id, 'invoice.resent')).toHaveLength(1);
    expect((await audits(o.id, 'invoice.updated')).at(-1)?.metadata).toMatchObject({
      status: 'OPEN',
      reason: 'Wrong rate billed (fake)',
      sendUpdate: true,
      changed: { totalCents: { from: 12_345, to: 20_000 } },
    });
    expect((await history(o.id))[0]?.body).toBe(
      'Invoice edited (total $123.45 to $200.00): Wrong rate billed (fake) (saved and sent to the client)',
    );
    // The next pay page charges the new total.
    expectOk(await pay(o.id));
    const fresh = (await paymentsOf(o.id)).at(-1);
    expect(fresh).toMatchObject({ status: 'PENDING', amountCents: 20_000 });
  });

  it('with sendUpdate false, nothing goes to the client', async () => {
    const o = await send((await create()).id);
    expectOk(
      await edit(o.id, {
        lines: lines(15_000),
        dueOn: nyDay(30),
        reason: 'Typo in the description (fake)',
        sendUpdate: false,
      }),
    );
    expect(await audits(o.id, 'invoice.resent')).toHaveLength(0);
  });

  // Invoices Review 3 R02: Save Only and Save & Notify are told apart in the audit and the history;
  // the invoice keeps its id, its number and what its history already held.
  it('Save Only keeps the id, the number and the earlier history, and says the client was not notified', async () => {
    const o = await send((await create()).id);
    const before = await history(o.id);
    const saved = Invoice.parse(
      expectOk(
        await edit(o.id, {
          lines: lines(12_345),
          dueOn: nyDay(30),
          internalNote: 'Fake private note for the team',
          reason: 'Private note added (fake)',
          sendUpdate: false,
        }),
      ).body,
    );
    expect(saved).toMatchObject({
      id: o.id,
      number: o.number,
      status: 'OPEN',
      totalCents: 12_345,
      internalNote: 'Fake private note for the team',
    });
    // Read again: the private edit is stored.
    const again = Invoice.parse(expectOk(await t.firm('get', `/${o.id}`, t.people.ownerA)).body);
    expect(again.internalNote).toBe('Fake private note for the team');
    const after = await history(o.id);
    expect(after[0]?.body).toBe(
      'Invoice edited: Private note added (fake) (saved only, client not notified)',
    );
    expect(after.slice(1).map((e) => e.id)).toEqual(before.map((e) => e.id));
    expect((await audits(o.id, 'invoice.updated')).at(-1)?.metadata).toMatchObject({
      status: 'OPEN',
      reason: 'Private note added (fake)',
      sendUpdate: false,
    });
    expect(await audits(o.id, 'invoice.resent')).toHaveLength(0);
    // The client's copy never shows the private note.
    const mine = expectOk(await t.portal('get', `/${o.id}`, t.people.primary)).body;
    expect(JSON.stringify(mine)).not.toContain('Fake private note');
  });

  it('saves again when its assigned staff member has since been deactivated', async () => {
    const o = await send((await create({ assignedUserId: t.people.staffA.id })).id);
    const member = { businessId_userId: { businessId: t.ids.firmA, userId: t.people.staffA.id } };
    await t.inScope(t.ids.firmA, (tx) =>
      tx.membership.update({ where: member, data: { status: 'DEACTIVATED' } }),
    );
    try {
      const saved = Invoice.parse(
        expectOk(
          await edit(o.id, {
            lines: lines(12_345),
            dueOn: nyDay(30),
            assignedUserId: t.people.staffA.id,
            notesToClient: 'Fake note for the client',
            reason: 'Note added (fake)',
            sendUpdate: false,
          }),
        ).body,
      );
      expect(saved.notesToClient).toBe('Fake note for the client');
      expect(saved.assignedTo?.userId).toBe(t.people.staffA.id);
      // Someone newly chosen must still be an active member.
      const fresh = await send((await create()).id);
      await refused(
        edit(fresh.id, {
          lines: lines(12_345),
          dueOn: nyDay(30),
          assignedUserId: t.people.staffA.id,
          reason: 'x',
          sendUpdate: false,
        }),
        404,
        'NOT_FOUND',
      );
    } finally {
      await t.inScope(t.ids.firmA, (tx) =>
        tx.membership.update({ where: member, data: { status: 'ACTIVE' } }),
      );
    }
  });

  it('with a payment on it (partly paid), or paid or canceled, it stays as it is: 409', async () => {
    const o = await send((await create()).id);
    expectOk(
      await t.firm('post', `/${o.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: 2_000,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      }),
    );
    // I-N10: the list says how money came in (the Payment Method filter).
    const listed = (
      expectOk(await t.firm('get', '?limit=100', t.people.ownerA)).body as {
        items: { id: string; paymentMethods: string[] }[];
      }
    ).items.find((i) => i.id === o.id);
    expect(listed?.paymentMethods).toEqual(['CASH']);
    const body = { lines: lines(20_000), dueOn: nyDay(30), reason: 'Wrong rate (fake)' };
    await refused(edit(o.id, body), 409, 'HAS_PAYMENTS');
    expect(
      Invoice.parse(expectOk(await t.firm('get', `/${o.id}`, t.people.ownerA)).body),
    ).toMatchObject({ totalCents: 12_345 });
    const c = await send((await create()).id);
    expectOk(await t.firm('post', `/${c.id}/cancel`, t.people.ownerA, { reason: 'Billed twice' }));
    await refused(edit(c.id, body), 409, 'INVOICE_CLOSED');
  });
});
