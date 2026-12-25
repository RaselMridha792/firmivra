// Invoices Review 3 R10: the billing work queue (GET /business/invoices/work-queue). Drafts,
// scheduled invoices, overdue balances and failed sends, each row with its status, balance and
// next action. Archived, canceled and paid invoices are never work; Staff see their own clients
// only; another firm's invoices never show. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TxClient } from '@firmivra/db';
import { InvoiceWorkQueue, type InvoiceWorkQueueView } from '@firmivra/types';
import { expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r10queue');
});
afterAll(async () => {
  await t.app.close();
});

const create = async (clientId: string, extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Fake payroll month', unitAmountCents: 12_000 }],
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );
const send = async (id: string) =>
  Invoice.parse(expectOk(await t.firm('post', `/${id}/send`, t.people.ownerA, {})).body);
const queue = async (who = t.people.ownerA, businessId?: string) =>
  InvoiceWorkQueue.parse(
    expectOk(await t.firm('get', '/work-queue', who, undefined, businessId)).body,
  );
const ids = (q: InvoiceWorkQueue, view: InvoiceWorkQueueView) =>
  q.items.filter((i) => i.view === view).map((i) => i.invoice.id);
const row = (q: InvoiceWorkQueue, view: InvoiceWorkQueueView, id: string) =>
  q.items.find((i) => i.view === view && i.invoice.id === id);
/** The newest email copy of the invoice's `invoice.sent` notice. */
const newestEmail = (tx: TxClient, invoiceId: string) =>
  tx.notificationDelivery.findFirstOrThrow({
    where: {
      businessId: t.ids.firmA,
      channel: 'EMAIL',
      notification: { type: 'invoice.sent', entityId: invoiceId },
    },
    orderBy: { createdAt: 'desc' },
    include: { notification: true },
  });
/**
 * A copy of the invoice email that the provider refused, newer than the one the send made. The
 * outbox may already have sent that one (a sent row is final), so the failure is its own notice,
 * written as the sender records a refusal: queued, then failed after its tries.
 */
const failEmail = (invoiceId: string) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const { notification: n } = await newestEmail(tx, invoiceId);
    const copy = await tx.notification.create({
      data: {
        businessId: t.ids.firmA,
        recipientUserId: n.recipientUserId,
        category: n.category,
        type: n.type,
        entityType: n.entityType,
        entityId: n.entityId,
        payload: n.payload ?? {},
      },
    });
    const d = await tx.notificationDelivery.create({
      data: {
        businessId: t.ids.firmA,
        notificationId: copy.id,
        channel: 'EMAIL',
      },
    });
    await tx.notificationDelivery.update({
      where: { id: d.id },
      data: { status: 'FAILED', attempts: 3, lastError: 'MessageRejected' },
    });
  });
/** Marks the newest copy sent, as the sender job would, unless it is already final. */
const markSent = (invoiceId: string) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const d = await newestEmail(tx, invoiceId);
    if (d.status === 'SENT' || d.status === 'SKIPPED') return;
    await tx.notificationDelivery.update({
      where: { id: d.id },
      data: { status: 'SENT', attempts: d.attempts + 1, sentAt: new Date() },
    });
  });

describe('GET /business/invoices/work-queue (R10)', () => {
  it('lists drafts, scheduled and overdue invoices with their next action', async () => {
    const draft = await create(t.ids.one);
    const scheduled = await send((await create(t.ids.one, { scheduledFor: nyDay(5) })).id);
    expect(scheduled.status).toBe('SCHEDULED');
    const overdue = await t.draft(t.ids.two, { status: 'OPEN', dueOn: nyDay(-3) });
    const notYet = await t.draft(t.ids.two, { status: 'OPEN', dueOn: nyDay(3) });
    const q = await queue();
    expect(row(q, 'DRAFTS', draft.id)).toMatchObject({
      nextAction: 'SEND',
      failedSend: null,
      invoice: { status: 'DRAFT', number: draft.number, balanceDueCents: 12_000 },
    });
    expect(row(q, 'SCHEDULED', scheduled.id)).toMatchObject({
      nextAction: 'WAIT_FOR_SEND',
      invoice: { status: 'SCHEDULED', scheduledFor: nyDay(5), sentAt: null },
    });
    expect(row(q, 'OVERDUE', overdue.id)).toMatchObject({
      nextAction: 'REMIND_OR_RECORD',
      invoice: { status: 'OPEN', dueState: 'OVERDUE', balanceDueCents: 50_000 },
    });
    // A scheduled invoice is not overdue or sent; one due later is not overdue.
    expect(ids(q, 'OVERDUE')).not.toContain(notYet.id);
    expect(ids(q, 'OVERDUE')).not.toContain(scheduled.id);
    expect(q.today).toBe(nyDay(0));
    for (const view of ['DRAFTS', 'SCHEDULED', 'OVERDUE', 'FAILED_SENDS'] as const) {
      expect(q.counts[view]).toBe(ids(q, view).length);
    }
    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.count({ where: { action: 'invoices.work_queue_listed' } }),
    );
    expect(audit).toBeGreaterThan(0);
  });

  it('shows a failed send until a later email to that address goes', async () => {
    const inv = await send((await create(t.ids.one)).id);
    expect(ids(await queue(), 'FAILED_SENDS')).not.toContain(inv.id);
    await failEmail(inv.id);
    const failed = row(await queue(), 'FAILED_SENDS', inv.id);
    const email = t.people.primary.email;
    expect(failed).toMatchObject({
      nextAction: 'RESEND',
      invoice: { status: 'OPEN' },
      failedSend: {
        event: 'INVOICE',
        destination: `${email[0]}•••${email.slice(email.lastIndexOf('@'))}`,
      },
    });
    // Resent: the new email is queued, so the invoice leaves the view.
    expectOk(await t.firm('post', `/${inv.id}/resend`, t.people.ownerA, {}));
    expect(ids(await queue(), 'FAILED_SENDS')).not.toContain(inv.id);
    // That one sent: still clear.
    await markSent(inv.id);
    expect(ids(await queue(), 'FAILED_SENDS')).not.toContain(inv.id);
  });

  it('never lists canceled, archived or paid invoices', async () => {
    const canceled = await send((await create(t.ids.one)).id);
    await failEmail(canceled.id);
    expectOk(
      await t.firm('post', `/${canceled.id}/cancel`, t.people.ownerA, { reason: 'Billed twice' }),
    );
    const archived = await create(t.ids.one);
    expectOk(await t.firm('post', `/${archived.id}/archive`, t.people.ownerA, {}));
    const paid = await t.draft(t.ids.one, { status: 'OPEN', dueOn: nyDay(-5) });
    expectOk(
      await t.firm('post', `/${paid.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: paid.balanceDueCents,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
      }),
    );
    const q = await queue();
    const all = q.items.map((i) => i.invoice.id);
    for (const id of [canceled.id, archived.id, paid.id]) expect(all).not.toContain(id);
  });

  it("is Staff's own clients only, and never another firm's", async () => {
    const mine = await create(t.ids.one);
    const theirs = await create(t.ids.two);
    const staff = await queue(t.people.staffA);
    expect(ids(staff, 'DRAFTS')).toContain(mine.id);
    expect(ids(staff, 'DRAFTS')).not.toContain(theirs.id);
    expect(staff.items.every((i) => i.invoice.client.id === t.ids.one)).toBe(true);
    const other = await queue(t.people.ownerB, t.ids.firmB);
    expect(other.items).toEqual([]);
    expect(other.counts).toEqual({ DRAFTS: 0, SCHEDULED: 0, OVERDUE: 0, FAILED_SENDS: 0 });
    // Firm A's member cannot read firm B's queue.
    const res = await t.firm('get', '/work-queue', t.people.ownerA, undefined, t.ids.firmB);
    expect([403, 404]).toContain(res.status);
  });
});
