// Invoices Review 3 R08: POST /business/invoices/{id}/send names its channel. Send to Client
// (emailClient true) emails the client and shows the invoice in the portal; Publish to Portal
// (false) shows it in the portal only, with no email queued; left out, the invoice's own setting
// stays. A scheduled send keeps the chosen channel for its day. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InvoiceTimeline } from '@firmivra/types';
import { expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r3sc');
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
const send = async (id: string, body: object) =>
  Invoice.parse(expectOk(await t.firm('post', `/${id}/send`, t.people.ownerA, body)).body);
const timeline = async (id: string) =>
  InvoiceTimeline.parse(expectOk(await t.firm('get', `/${id}/timeline`, t.people.ownerA)).body);
/** The email copies queued for the invoice's "sent" notice. */
const emails = (invoiceId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.notificationDelivery.count({
      where: {
        businessId: t.ids.firmA,
        channel: 'EMAIL',
        notification: { type: 'invoice.sent', entityId: invoiceId },
      },
    }),
  );
/** The channel the audit entry of the send recorded. */
const audited = async (invoiceId: string, action: string) => {
  const row = await t.inScope(t.ids.firmA, (tx) =>
    tx.auditLog.findFirstOrThrow({
      where: { businessId: t.ids.firmA, action, entityId: invoiceId },
      orderBy: { createdAt: 'desc' },
    }),
  );
  return (row.metadata as { channel?: string }).channel;
};

describe('send controls (Invoices Review 3 R08)', () => {
  it('Send to Client emails a draft saved without email', async () => {
    const draft = await create({ emailClient: false });
    const sent = await send(draft.id, { emailClient: true });
    expect(sent.status).toBe('OPEN');
    expect(sent.emailClient).toBe(true);
    expect(await emails(sent.id)).toBeGreaterThan(0);
    expect(await audited(sent.id, 'invoice.sent')).toBe('EMAIL_AND_PORTAL');
    expect((await timeline(sent.id)).items[0]).toMatchObject({
      event: 'INVOICE_SENT',
      channel: 'EMAIL',
    });
  });

  it('Publish to Portal queues no email, even for a draft saved with email on', async () => {
    const draft = await create({ emailClient: true });
    const sent = await send(draft.id, { emailClient: false });
    expect(sent.status).toBe('OPEN');
    expect(sent.emailClient).toBe(false);
    expect(await emails(sent.id)).toBe(0);
    expect(await audited(sent.id, 'invoice.sent')).toBe('PORTAL_ONLY');
    expect((await timeline(sent.id)).items[0]).toMatchObject({
      event: 'INVOICE_SENT',
      channel: 'PORTAL',
      outcome: 'NOT_EMAILED',
    });
  });

  it('keeps the invoice’s own setting when the send names no channel', async () => {
    const off = await send((await create({ emailClient: false })).id, {});
    expect(off.emailClient).toBe(false);
    expect(await emails(off.id)).toBe(0);
    const on = await send((await create({ emailClient: true })).id, {});
    expect(on.emailClient).toBe(true);
    expect(await emails(on.id)).toBeGreaterThan(0);
  });

  it('a scheduled send keeps the chosen channel and sends nothing yet', async () => {
    const draft = await create({ scheduledFor: nyDay(5), emailClient: true });
    const scheduled = await send(draft.id, { emailClient: false });
    expect(scheduled.status).toBe('SCHEDULED');
    expect(scheduled.scheduledFor).toBe(nyDay(5));
    expect(scheduled.emailClient).toBe(false);
    expect(await emails(scheduled.id)).toBe(0);
    expect(await audited(scheduled.id, 'invoice.scheduled')).toBe('PORTAL_ONLY');
    expect((await timeline(scheduled.id)).items).toHaveLength(0);
  });

  it('refuses a body with anything else in it', async () => {
    const draft = await create();
    const res = await t.firm('post', `/${draft.id}/send`, t.people.ownerA, { channel: 'SMS' });
    expect(res.status).toBe(400);
  });
});
