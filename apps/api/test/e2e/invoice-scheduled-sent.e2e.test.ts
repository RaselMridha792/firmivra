// Invoices Review 3 R12: Scheduled and Sent. A scheduled invoice is never counted as dispatched
// before it goes out: it has no sent time, no email is made, the client sees it only as Upcoming,
// and it opens at the start of its day in the firm's time zone (not the minute before). Sent is
// when its email to the client actually went (the outbox's sent time), and it stays on the
// invoice once it is paid or overdue, so the Sent filter keeps listing it. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvoiceListItem, MyInvoiceList } from '@firmivra/types';
import { zonedInstant } from '../../src/appointments/calendar.js';
import { InvoiceJobs } from '../../src/payments/invoices/invoice-jobs.js';
import { expectOk, Invoice, InvoiceList, nyDay, startInvoiceApp } from './invoice-setup.js';

const NY = 'America/New_York';
let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r12sched');
});
afterAll(async () => {
  await t.app.close();
});

const create = async (extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: 'Fake quarterly review', unitAmountCents: 25_000 }],
        dueOn: nyDay(20),
        ...extra,
      }),
    ).body,
  );
const send = async (id: string) =>
  Invoice.parse(expectOk(await t.firm('post', `/${id}/send`, t.people.ownerA, {})).body);
/** The invoice as the list shows it (its view comes from status, due state and sent time). */
const listed = async (id: string): Promise<InvoiceListItem> => {
  const list = InvoiceList.parse(
    expectOk(await t.firm('get', '?limit=100&archived=include', t.people.ownerA)).body,
  );
  const item = list.items.find((i) => i.id === id);
  if (!item) throw new Error(`invoice ${id} is not listed`);
  return item;
};
/** The client's portal status of each of their invoices, by id. */
const portalStatus = async () =>
  new Map(
    MyInvoiceList.parse(
      expectOk(await t.portal('get', '?limit=100', t.people.primary)).body,
    ).items.map((i) => [i.id, i.status]),
  );
/** The outbox row of the invoice's `invoice.sent` email, marked sent as the sender job does (when it has not yet). */
const markEmailSent = (invoiceId: string) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const d = await tx.notificationDelivery.findFirstOrThrow({
      where: {
        businessId: t.ids.firmA,
        channel: 'EMAIL',
        notification: { type: 'invoice.sent', entityId: invoiceId },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (d.status === 'SENT') return d.sentAt!.toISOString();
    const sentAt = new Date();
    await tx.notificationDelivery.update({
      where: { id: d.id },
      data: { status: 'SENT', sentAt, attempts: 1 },
    });
    return sentAt.toISOString();
  });
const runAt = async (now: Date) => {
  for (let i = 0; i < 50; i += 1) {
    const r = await t.app.get(InvoiceJobs).run({ businessIds: [t.ids.firmA], now });
    if (!r.skipped) return r;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('the invoice job stayed locked');
};

describe('Scheduled and Sent (Invoices Review 3 R12)', () => {
  it('a scheduled invoice is not dispatched until its day starts in the firm, then Sent once emailed', async () => {
    const tomorrow = nyDay(1);
    const inv = await send((await create({ scheduledFor: tomorrow })).id);
    expect(inv.status).toBe('SCHEDULED');
    expect(await listed(inv.id)).toMatchObject({
      status: 'SCHEDULED',
      scheduledFor: tomorrow,
      sentAt: null,
      issuedAt: null,
      dueState: null,
    });
    // The client sees it only as Upcoming (nothing to pay yet), and no email was made.
    expect((await portalStatus()).get(inv.id)).toBe('UPCOMING');
    const emails = await t.inScope(t.ids.firmA, (tx) =>
      tx.notification.count({ where: { type: 'invoice.sent', entityId: inv.id } }),
    );
    expect(emails).toBe(0);

    // 23:59 today in New York (tomorrow in UTC already): still scheduled.
    await runAt(new Date(zonedInstant(NY, nyDay(0), 23 * 60 + 59)));
    expect((await listed(inv.id)).status).toBe('SCHEDULED');
    // 00:01 tomorrow in New York: it opens and its email is queued. It is Sent only from the
    // moment the outbox sends that email (right away here, or when the test marks it).
    await runAt(new Date(zonedInstant(NY, tomorrow, 1)));
    const opened = await listed(inv.id);
    expect(opened).toMatchObject({ status: 'OPEN', scheduledFor: null });
    expect((await portalStatus()).get(inv.id)).toBe('PENDING');
    // Sent carries the outbox's time for that email.
    const sentAt = await markEmailSent(inv.id);
    expect((await listed(inv.id)).sentAt).toBe(sentAt);
  });

  it('keeps the sent time once the invoice is paid, or overdue, so Sent still lists it', async () => {
    const paid = await send((await create()).id);
    const paidSentAt = await markEmailSent(paid.id);
    expectOk(
      await t.firm('post', `/${paid.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: 25_000,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      }),
    );
    expect(await listed(paid.id)).toMatchObject({ status: 'PAID', sentAt: paidSentAt });

    const late = await send((await create()).id);
    const lateSentAt = await markEmailSent(late.id);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoice.update({
        where: { businessId_id: { businessId: t.ids.firmA, id: late.id } },
        data: { dueOn: new Date(`${nyDay(-2)}T00:00:00.000Z`) },
      }),
    );
    expect(await listed(late.id)).toMatchObject({
      status: 'OPEN',
      dueState: 'OVERDUE',
      sentAt: lateSentAt,
    });
  });

  it('a draft, or an invoice published to the portal with no email, is never Sent', async () => {
    const draft = await create();
    expect(await listed(draft.id)).toMatchObject({ status: 'DRAFT', sentAt: null });
    const portalOnly = Invoice.parse(
      expectOk(
        await t.firm('post', `/${(await create()).id}/send`, t.people.ownerA, {
          emailClient: false,
        }),
      ).body,
    );
    expect(portalOnly.status).toBe('OPEN');
    expect(await listed(portalOnly.id)).toMatchObject({ status: 'OPEN', sentAt: null });
    expect((await portalStatus()).get(portalOnly.id)).toBe('PENDING');
  });
});
