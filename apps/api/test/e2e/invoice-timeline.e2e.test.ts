// Invoices Review 3 R07: GET /business/invoices/{id}/timeline. Each time the invoice, a reminder
// or a receipt went to the client, with who did it, when, where it went (a masked address) and
// what became of it: Queued, Sent, Failed or Not emailed, never "delivered". The latest send is
// given for the resend step. Staff reach their own clients' invoices only. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvoiceHistory, InvoiceTimeline } from '@firmivra/types';
import { expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r3tl');
});
afterAll(async () => {
  await t.app.close();
});

const create = async (extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: 'Fake bookkeeping', unitAmountCents: 20_000 }],
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );
const send = async (id: string, who = t.people.ownerA) =>
  Invoice.parse(expectOk(await t.firm('post', `/${id}/send`, who, {})).body);
const timeline = async (id: string, who = t.people.ownerA) =>
  InvoiceTimeline.parse(expectOk(await t.firm('get', `/${id}/timeline`, who)).body);
/** The masked form of a test login's address, as the API writes it. */
const masked = (email: string) => `${email[0]}•••${email.slice(email.lastIndexOf('@'))}`;
/** The outbox row of the invoice's newest email copy. */
const delivery = (invoiceId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.notificationDelivery.findFirstOrThrow({
      where: {
        businessId: t.ids.firmA,
        channel: 'EMAIL',
        notification: { type: 'invoice.sent', entityId: invoiceId },
      },
      orderBy: { createdAt: 'desc' },
    }),
  );
/** Marks that copy sent, as the sender job would (a sent or skipped row is final). */
const markSent = async (invoiceId: string) => {
  const d = await delivery(invoiceId);
  if (d.status === 'SENT' || d.status === 'SKIPPED') return d.status;
  await t.inScope(t.ids.firmA, (tx) =>
    tx.notificationDelivery.update({
      where: { id: d.id },
      data: { status: 'SENT', sentAt: new Date(), attempts: 1 },
    }),
  );
  return 'SENT' as const;
};
/** The timeline's word for a finished outbox row. */
const OUTCOME = { SENT: 'SENT', SKIPPED: 'NOT_EMAILED' };

describe('the activity timeline (Invoices Review 3 R07)', () => {
  it('is empty for a draft and a scheduled invoice: nothing went to the client', async () => {
    const draft = await create();
    expect(await timeline(draft.id)).toMatchObject({ items: [], lastSend: null });
    const later = await send((await create({ scheduledFor: nyDay(5) })).id);
    expect(later.status).toBe('SCHEDULED');
    expect((await timeline(later.id)).items).toEqual([]);
  });

  it('shows the send with its actor, masked address and outcome, then the resend on top', async () => {
    const inv = await send((await create()).id, t.people.adminA);
    expect(inv.status).toBe('OPEN');
    const address = masked(t.people.primary.email);

    // The line follows the email's outbox row, here once the sender is done with it (each
    // outbox status has its own case in the unit test).
    const sent = {
      event: 'INVOICE_SENT',
      actor: { userId: t.people.adminA.id },
      automatic: false,
      channel: 'EMAIL',
      destination: address,
    };
    const final = await markSent(inv.id);
    const once = await timeline(inv.id);
    expect(once.items).toHaveLength(1);
    expect(once.items[0]).toMatchObject({ ...sent, outcome: OUTCOME[final] });
    // The address is never whole, and only the primary login is a recipient (one address below).
    const first = await timeline(inv.id);
    expect(JSON.stringify(first)).not.toContain(t.people.primary.email);
    expect(JSON.stringify(first)).not.toContain(t.people.spouse.email);
    expect(first.lastSend).toMatchObject({ id: first.items[0]!.id, event: 'INVOICE_SENT' });
    expect(first.recipients).toEqual([address]);
    expect(first.emailClient).toBe(true);

    expectOk(await t.firm('post', `/${inv.id}/resend`, t.people.ownerA, {}));
    const after = await timeline(inv.id);
    expect(after.items.map((i) => i.event)).toEqual(['INVOICE_RESENT', 'INVOICE_SENT']);
    expect(after.items[0]).toMatchObject({
      actor: { userId: t.people.ownerA.id },
      channel: 'EMAIL',
      destination: address,
    });
    expect(after.lastSend?.id).toBe(after.items[0]!.id);
    // The sends are on the timeline, not among the History card's notes.
    const history = InvoiceHistory.parse(
      expectOk(await t.firm('get', `/${inv.id}/history`, t.people.ownerA)).body,
    );
    expect(history.items.map((h) => h.type)).not.toContain('SENT');
    expect(history.items.map((h) => h.type)).not.toContain('RESENT');
  });

  it('says Not emailed for a portal-only invoice, and never Delivered', async () => {
    const inv = await send((await create({ emailClient: false })).id);
    const got = await timeline(inv.id);
    expect(got.items).toHaveLength(1);
    expect(got.items[0]).toMatchObject({
      event: 'INVOICE_SENT',
      channel: 'PORTAL',
      destination: 'Client portal notice',
      outcome: 'NOT_EMAILED',
    });
    expect(got.emailClient).toBe(false);
    expect(JSON.stringify(got).toUpperCase()).not.toContain('DELIVERED');
  });

  it('shows a send that reached nobody when the client has no portal login', async () => {
    const lonely = await t.inScope(t.ids.firmA, async (tx) => {
      const c = await tx.client.create({
        data: { businessId: t.ids.firmA, displayName: `Fake No Login ${randomUUID().slice(0, 6)}` },
      });
      return c.id;
    });
    const open = await t.draft(lonely, { status: 'OPEN' });
    expectOk(await t.firm('post', `/${open.id}/resend`, t.people.ownerA, {}));
    const got = await timeline(open.id);
    expect(got.recipients).toEqual([]);
    expect(got.items).toHaveLength(1);
    expect(got.items[0]).toMatchObject({
      event: 'INVOICE_SENT',
      actor: { userId: t.people.ownerA.id },
      channel: 'PORTAL',
      destination: 'No active client login to notify',
      outcome: 'NOT_EMAILED',
    });
  });

  it('adds a receipt sent for a recorded payment', async () => {
    const inv = await send((await create()).id);
    expectOk(
      await t.firm('post', `/${inv.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: 5_000,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
        sendReceipt: true,
      }),
    );
    const got = await timeline(inv.id);
    const receipt = got.items.find((i) => i.event === 'RECEIPT');
    expect(receipt).toMatchObject({
      channel: 'EMAIL',
      destination: masked(t.people.primary.email),
    });
    // The latest send of the invoice itself is still the send, not the receipt.
    expect(got.lastSend?.event).toBe('INVOICE_SENT');
  });

  it('is the firm’s own: Staff see their clients’ only, another firm and the client never', async () => {
    const mine = await send((await create()).id);
    expectOk(await t.firm('get', `/${mine.id}/timeline`, t.people.staffA));
    const notMine = await t.draft(t.ids.two, { status: 'OPEN' });
    expect((await t.firm('get', `/${notMine.id}/timeline`, t.people.staffA)).status).toBe(404);
    expect(
      (await t.firm('get', `/${mine.id}/timeline`, t.people.ownerB, undefined, t.ids.firmB)).status,
    ).toBe(404);
    expect((await t.portal('get', `/${mine.id}/timeline`, t.people.primary)).status).toBe(404);
  });
});
