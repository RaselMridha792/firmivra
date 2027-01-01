// End-to-end: Invoices Review 3 R15, automated reminders and receipts. The firm's reminder and
// receipt settings are saved through Settings > Payments and read back as saved; the daily job then
// sends a reminder only on the saved days before the due date, overdue notices on the saved repeat
// up to the cap, each once, and never for a paid or canceled balance. An invoice set to the portal
// only keeps its reminders out of email (the setting is inherited), an old stored billing switch
// does not stop them (notices about the client's own invoices always email), and turning a
// setting on sends nothing to existing clients by itself. Client notices go to the client's primary login
// only (q27), so the spouse's login gets none of them. Synthetic data only.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaymentPreferences } from '@firmivra/types';
import { InvoiceJobs } from '../../src/payments/invoices/invoice-jobs.js';
import { InvoiceNotices } from '../../src/payments/invoices/invoice-notices.js';
import { expectOk, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
let jobs: InvoiceJobs;
beforeAll(async () => {
  t = await startInvoiceApp('r15');
  jobs = t.app.get(InvoiceJobs);
});
afterAll(async () => {
  await t.app.close();
});

const today = nyDay(0);
// 10:00 or 11:00 in New York, after the 9:00 start of the day's reminders.
const later = new Date(`${today}T15:00:00.000Z`);
const runJob = (now = later) => jobs.run({ now, businessIds: [t.ids.firmA] });

/** Settings > Payments, through the API. */
const prefsCall = async (method: 'get' | 'patch', body?: object) => {
  const res = await request(t.app.getHttpServer())
    [method]('/api/v1/business/settings/payment-preferences')
    .set('x-business-id', t.ids.firmA)
    .set('authorization', `Bearer ${await t.tokenFor(t.people.ownerA.email)}`)
    .send(body);
  return PaymentPreferences.parse(expectOk(res).body);
};
const savePrefs = async (reminders: Partial<PaymentPreferences['reminders']>) => {
  const start = await prefsCall('get');
  return prefsCall('patch', { ...start, reminders: { ...start.reminders, ...reminders } });
};

/** An open invoice of client one due on `dueOn`, written straight to the database. */
const open = (
  dueOn: string,
  extra: { emailClient?: boolean; cents?: number; clientId?: string } = {},
) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const invoice = await tx.invoice.create({
      data: {
        businessId: t.ids.firmA,
        clientId: extra.clientId ?? t.ids.one,
        number: `INV-R15-${randomUUID().slice(0, 8)}`,
        dueOn: new Date(`${dueOn}T00:00:00.000Z`),
        emailClient: extra.emailClient ?? true,
      },
    });
    await tx.invoiceLine.create({
      data: {
        businessId: t.ids.firmA,
        invoiceId: invoice.id,
        description: 'Fake R15 service',
        unitAmountCents: extra.cents ?? 5_000,
      },
    });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { status: 'OPEN', issuedAt: new Date() },
    });
    return invoice.id;
  });
const pay = (invoiceId: string, amountCents: number, extra: object = {}) =>
  t.firm('post', `/${invoiceId}/offline-payments`, t.people.ownerA, {
    method: 'CASH',
    amountCents,
    receivedOn: today,
    idempotencyKey: randomUUID(),
    ...extra,
  });
const cancel = (invoiceId: string) =>
  t.firm('post', `/${invoiceId}/cancel`, t.people.ownerA, { reason: 'Billed by mistake' });

/** The client's reminder and overdue notices for the invoice: their steps, in the bell. */
const stepsOf = (invoiceId: string) =>
  t.inScope(t.ids.firmA, async (tx) =>
    (
      await tx.notification.findMany({
        where: {
          businessId: t.ids.firmA,
          entityId: invoiceId,
          recipientUserId: t.people.primary.id,
          type: { in: ['invoice.reminder', 'invoice.overdue'] },
        },
        select: { eventKey: true },
      })
    ).map((n) => n.eventKey?.split(':')[2]),
  );
/**
 * One notice type for the invoice, per client login: its bell items, the email copies that go
 * (queued, sent or retried) and the ones the person's preference stopped (SKIPPED).
 */
const emailsOf = (invoiceId: string, type: string) =>
  t.inScope(t.ids.firmA, async (tx) => {
    const of = async (userId: string) => {
      const notification = { entityId: invoiceId, type, recipientUserId: userId };
      const emails = await tx.notificationDelivery.findMany({
        where: { businessId: t.ids.firmA, channel: 'EMAIL', notification },
        select: { status: true },
      });
      return {
        bell: await tx.notification.count({ where: { businessId: t.ids.firmA, ...notification } }),
        email: emails.filter((e) => e.status !== 'SKIPPED').length,
        stopped: emails.filter((e) => e.status === 'SKIPPED').length,
      };
    };
    return { primary: await of(t.people.primary.id), spouse: await of(t.people.spouse.id) };
  });
const billingEmails = (userId: string, email: boolean) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.notificationPreference.upsert({
      where: {
        businessId_userId_category: { businessId: t.ids.firmA, userId, category: 'BILLING' },
      },
      create: { businessId: t.ids.firmA, userId, category: 'BILLING', email },
      update: { email },
    }),
  );

describe('R15: saved reminder settings drive the job', () => {
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    ids.in3 = await open(nyDay(3));
    ids.in2 = await open(nyDay(2));
    ids.late1 = await open(nyDay(-1));
    ids.late3 = await open(nyDay(-3));
    ids.late5 = await open(nyDay(-5));
  });

  it('saves the timing and the cap, reads them back, and sends each step once', async () => {
    const saved = await savePrefs({
      sendReminders: true,
      reminderDaysBeforeList: [3],
      notifyOverdue: true,
      overdueReminderDays: 2,
      overdueReminderMax: 2,
    });
    expect(saved.reminders).toMatchObject({
      sendReminders: true,
      reminderDaysBeforeList: [3],
      notifyOverdue: true,
      overdueReminderDays: 2,
      overdueReminderMax: 2,
    });
    expect((await prefsCall('get')).reminders).toEqual(saved.reminders);

    expect(await runJob()).toMatchObject({ skipped: false, reminded: 3 });
    expect(await stepsOf(ids.in3!)).toEqual(['before-3']);
    expect(await stepsOf(ids.late1!)).toEqual(['overdue-1']);
    // Every 2 days after the first: day 3 late is the second notice; day 5 would be the third.
    expect(await stepsOf(ids.late3!)).toEqual(['overdue-2']);
    for (const id of [ids.in2!, ids.late5!]) expect(await stepsOf(id)).toEqual([]);
    // A retried or later run that day sends none again.
    expect(await runJob(new Date(later.getTime() + 15 * 60_000))).toMatchObject({ reminded: 0 });
    expect(await stepsOf(ids.in3!)).toEqual(['before-3']);
  });

  it('a client with no portal login is not reminded, and the audit log does not say so', async () => {
    const client = await t.inScope(t.ids.firmA, (tx) =>
      tx.client.create({ data: { businessId: t.ids.firmA, displayName: 'No login (fake)' } }),
    );
    const id = await open(nyDay(-1), { clientId: client.id });
    expect(await runJob()).toMatchObject({ skipped: false, reminded: 0 });
    const audits = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.count({ where: { entityId: id, action: 'invoice.reminder_sent' } }),
    );
    expect(audits).toBe(0);
    await cancel(id);
  });

  it('turned off, sends nothing, even at a step', async () => {
    const quiet = await open(nyDay(3));
    await savePrefs({ sendReminders: false, notifyOverdue: false });
    expect(await runJob()).toMatchObject({ reminded: 0 });
    expect(await stepsOf(quiet)).toEqual([]);
    await savePrefs({ sendReminders: true, notifyOverdue: true });
  });
});

describe('R15: never for a paid or canceled balance', () => {
  it('reminds a part-paid invoice, and never a paid or canceled one at the same step', async () => {
    const part = await open(nyDay(3));
    const paid = await open(nyDay(3));
    const canceled = await open(nyDay(3));
    expectOk(await pay(part, 1_000));
    expectOk(await pay(paid, 5_000));
    expectOk(await cancel(canceled));
    await runJob();
    expect(await stepsOf(part)).toEqual(['before-3']);
    expect(await stepsOf(paid)).toEqual([]);
    expect(await stepsOf(canceled)).toEqual([]);
  });

  it('drops a reminder already picked when the invoice is paid before it goes', async () => {
    const id = await open(nyDay(3));
    expectOk(await pay(id, 5_000));
    // As the job would send it, with the step's key: the invoice is no longer open.
    await t.app
      .get(InvoiceNotices)
      .remind('invoice.reminder', t.ids.firmA, id, `invoice.reminder:${id}:before-3:${nyDay(3)}`);
    expect(await stepsOf(id)).toEqual([]);
    expect(await emailsOf(id, 'invoice.reminder')).toEqual({
      primary: { bell: 0, email: 0, stopped: 0 },
      spouse: { bell: 0, email: 0, stopped: 0 },
    });
  });
});

describe("R15: the invoice's and the client's own choices", () => {
  it("keeps a portal-only invoice's reminders out of email (inherited from the invoice)", async () => {
    const emailed = await open(nyDay(3));
    const portalOnly = await open(nyDay(3), { emailClient: false });
    await runJob();
    expect(await emailsOf(emailed, 'invoice.reminder')).toEqual({
      primary: { bell: 1, email: 1, stopped: 0 },
      spouse: { bell: 0, email: 0, stopped: 0 },
    });
    expect(await emailsOf(portalOnly, 'invoice.reminder')).toEqual({
      primary: { bell: 1, email: 0, stopped: 0 },
      spouse: { bell: 0, email: 0, stopped: 0 },
    });
  });

  // Notices about the client's own invoices always email (Client Portal guide 9.2; an older
  // stored billing switch counts as on), so a stored "off" row stops neither copy.
  it('still emails reminders and receipts when an old billing switch is stored off', async () => {
    await billingEmails(t.people.primary.id, false);
    try {
      const id = await open(nyDay(3));
      await runJob();
      expect(await emailsOf(id, 'invoice.reminder')).toEqual({
        primary: { bell: 1, email: 1, stopped: 0 },
        spouse: { bell: 0, email: 0, stopped: 0 },
      });
      expectOk(await pay(id, 5_000, { sendReceipt: true }));
      expect(await emailsOf(id, 'payment.received')).toEqual({
        primary: { bell: 1, email: 1, stopped: 0 },
        spouse: { bell: 0, email: 0, stopped: 0 },
      });
    } finally {
      await billingEmails(t.people.primary.id, true);
    }
  });
});

describe('R15: no blanket emails to existing clients', () => {
  it('turning Automatic Receipts on sends nothing for earlier payments; later ones get one', async () => {
    await savePrefs({ autoReceipts: false });
    const before = await open(nyDay(20));
    expectOk(await pay(before, 1_000));
    expect((await emailsOf(before, 'payment.received')).primary).toEqual({
      bell: 0,
      email: 0,
      stopped: 0,
    });

    expect((await savePrefs({ autoReceipts: true })).reminders.autoReceipts).toBe(true);
    expect((await emailsOf(before, 'payment.received')).primary).toEqual({
      bell: 0,
      email: 0,
      stopped: 0,
    });
    // The firm's own unticked box still wins for one payment.
    expectOk(await pay(before, 1_000, { sendReceipt: false }));
    expect((await emailsOf(before, 'payment.received')).primary).toEqual({
      bell: 0,
      email: 0,
      stopped: 0,
    });
    expectOk(await pay(before, 1_000));
    expect((await emailsOf(before, 'payment.received')).primary).toEqual({
      bell: 1,
      email: 1,
      stopped: 0,
    });
    await savePrefs({ autoReceipts: false });
  });

  it('turning reminders on reaches only the invoices at a step today, never the rest', async () => {
    await savePrefs({ sendReminders: false, notifyOverdue: false });
    const notYet = await open(nyDay(10));
    const longLate = await open(nyDay(-30));
    const atStep = await open(nyDay(3));
    const bells = () =>
      t.inScope(t.ids.firmA, (tx) =>
        tx.notification.count({
          where: {
            businessId: t.ids.firmA,
            type: { in: ['invoice.reminder', 'invoice.overdue'] },
          },
        }),
      );
    const start = await bells();
    await savePrefs({ sendReminders: true, notifyOverdue: true });
    // Saving sends nothing by itself.
    expect(await bells()).toBe(start);
    await runJob();
    expect(await stepsOf(atStep)).toEqual(['before-3']);
    expect(await stepsOf(notYet)).toEqual([]);
    expect(await stepsOf(longLate)).toEqual([]);
  });
});
