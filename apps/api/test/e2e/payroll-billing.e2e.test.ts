// End-to-end: Payroll Review 3 F12 and F13 (Dec 13). F12: an invoice for a Payroll plan bills the
// client's Payroll service that is on that plan (never a new "Requested" one), and its recurring
// invoice makes each period's invoice by itself on the due day, once, for that client, service and
// amount, without charging anything. F13: Stop Future Billing in Service & Billing holds the
// recurring invoices that bill the service from its stop day (custom or default), Send Now says so,
// Resume Billing bills the next period again, and a period missed while stopped is never billed;
// pausing only the service changes no billing. Synthetic data only.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engagement, RecurringInvoiceDetail } from '@firmivra/types';
import { InvoiceJobs } from '../../src/payments/invoices/invoice-jobs.js';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
/** Midday in New York on `nyDay(n)`: the firm's calendar day for the job's `now`. */
const noonOn = (n: number) => new Date(`${nyDay(n)}T17:00:00.000Z`);
const EVERY_3_WEEKS = { frequency: 'CUSTOM', intervalCount: 3, intervalUnit: 'WEEK' } as const;
const PLAN_CENTS = 12_500;

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
let payrollServiceId = '';
let planId = '';
beforeAll(async () => {
  t = await startInvoiceApp('r3f13');
  await t.inScope(t.ids.firmA, async (tx) => {
    const A = { businessId: t.ids.firmA };
    // The service a Payroll client's engagement is made with, and a plan of Services & Pricing.
    payrollServiceId = (
      await tx.service.create({ data: { ...A, kind: 'PAYROLL', name: 'Payroll (fake)' } })
    ).id;
    planId = (
      await tx.service.create({
        data: {
          ...A,
          kind: 'PAYROLL',
          name: 'Payroll Plus (fake)',
          pricingType: 'FIXED',
          basePriceCents: PLAN_CENTS,
          billingFrequency: 'MONTHLY',
        },
      })
    ).id;
  });
});
afterAll(async () => {
  await t.app.close();
});

let seq = 0;
/** A new client with a Payroll service on the plan, as Payroll's Add Client and Plan save it. */
const payrollClient = () =>
  t.inScope(t.ids.firmA, async (tx) => {
    const A = { businessId: t.ids.firmA };
    const client = await tx.client.create({
      data: { ...A, displayName: `Payroll client ${++seq} (fake)` },
    });
    const e = await tx.engagement.create({
      data: {
        ...A,
        clientId: client.id,
        serviceId: payrollServiceId,
        catalogServiceId: planId,
        package: 'Payroll Plus (fake)',
        title: 'Payroll',
      },
    });
    return { clientId: client.id, engagementId: e.id };
  });

const engagements = async (method: 'get' | 'post', path: string, body?: object) => {
  const req = request(t.app.getHttpServer())
    [method](`/api/v1/business/engagements${path}`)
    .set('x-business-id', t.ids.firmA)
    .set('authorization', `Bearer ${await t.tokenFor(t.people.ownerA.email)}`);
  return body === undefined ? req : req.send(body);
};
const engagement = async (id: string) =>
  Engagement.parse(expectOk(await engagements('get', `/${id}`)).body);
const detail = async (id: string) =>
  RecurringInvoiceDetail.parse(
    expectOk(await t.firm('get', `/recurring/${id}`, t.people.ownerA)).body,
  );

/**
 * The plan billed every 3 weeks: the first invoice sent 21 days ago, so the next one is due today
 * (the way invoice-recurring's tests backdate a schedule).
 */
const billed = async (clientId: string) => {
  const draft = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        serviceId: planId,
        lines: [{ description: 'Payroll Plus (fake)', unitAmountCents: PLAN_CENTS }],
        dueOn: nyDay(14),
        recurring: EVERY_3_WEEKS,
      }),
    ).body,
  );
  const sent = Invoice.parse(
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {})).body,
  );
  const id = sent.recurring!.id;
  await t.inScope(t.ids.firmA, async (tx) => {
    await tx.invoice.update({
      where: { businessId_id: { businessId: t.ids.firmA, id: sent.id } },
      data: { recurringPeriodOn: new Date(`${nyDay(-21)}T00:00:00Z`) },
    });
    await tx.recurringInvoice.update({
      where: { businessId_id: { businessId: t.ids.firmA, id } },
      data: {
        startOn: new Date(`${nyDay(-21)}T00:00:00Z`),
        nextSendOn: new Date(`${nyDay(0)}T00:00:00Z`),
      },
    });
  });
  return { first: sent, scheduleId: id };
};
const made = (scheduleId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.invoice.findMany({
      where: { businessId: t.ids.firmA, recurringInvoiceId: scheduleId },
      orderBy: { recurringPeriodOn: 'asc' },
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
    }),
  );
/** Another test file may hold the job's lock for a moment: try until a run is not skipped. */
const run = async (now?: Date) => {
  for (let i = 0; i < 50; i += 1) {
    const r = await t.app
      .get(InvoiceJobs)
      .run({ businessIds: [t.ids.firmA], ...(now ? { now } : {}) });
    if (!r.skipped) return r;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('the invoice job stayed locked');
};
const audits = (entityType: string, entityId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.auditLog.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, metadata: true },
    }),
  );

describe('Payroll Review 3 F12: automatic invoices for a Payroll plan', () => {
  it('bills the client Payroll service on that plan and makes the due period once, charging nothing', async () => {
    const { clientId, engagementId } = await payrollClient();
    const { first, scheduleId } = await billed(clientId);
    // The plan's invoice is for the Payroll service, not a new "Payroll Plus (fake) (Requested)".
    expect(first.service).toEqual({ id: engagementId, title: 'Payroll' });
    const services = await t.inScope(t.ids.firmA, (tx) =>
      tx.engagement.findMany({
        where: { businessId: t.ids.firmA, clientId },
        select: { id: true },
      }),
    );
    expect(services.map((s) => s.id)).toEqual([engagementId]);

    await run();
    await run();
    const invoices = await made(scheduleId);
    expect(invoices.map((i) => day(i.recurringPeriodOn))).toEqual([nyDay(-21), nyDay(0)]);
    const due = invoices[1]!;
    expect(due).toMatchObject({ clientId, engagementId, totalCents: PLAN_CENTS });
    expect(due.lines.map((l) => [l.description, l.unitAmountCents])).toEqual([
      ['Payroll Plus (fake)', PLAN_CENTS],
    ]);
    // Made, never charged: no payment of any kind on either invoice.
    const payments = await t.inScope(t.ids.firmA, (tx) =>
      tx.payment.count({ where: { invoiceId: { in: invoices.map((i) => i.id) } } }),
    );
    expect(payments).toBe(0);
    const s = await detail(scheduleId);
    expect([s.nextSendOn, s.occurrences, s.billingStop]).toEqual([nyDay(21), 2, null]);

    // The service shows the recurring invoice that bills it, though its own billing is one-time.
    const e = await engagement(engagementId);
    expect(e.billingInterval).toBe('ONE_TIME');
    expect(e.billingSchedule).toEqual({ id: scheduleId, status: 'ACTIVE', nextSendOn: nyDay(21) });
  });
});

describe('Payroll Review 3 F13: Stop Future Billing holds the recurring invoices of the service', () => {
  it('a custom stop day: earlier periods bill, later ones do not, Send Now says so, Resume bills the next', async () => {
    const { clientId, engagementId } = await payrollClient();
    const { first, scheduleId } = await billed(clientId);

    // Billing only, from a custom day three weeks on.
    const stopped = Engagement.parse(
      expectOk(
        await engagements('post', `/${engagementId}/billing-stop`, {
          stop: true,
          stopsOn: nyDay(21),
        }),
      ).body,
    );
    expect([stopped.stopFutureBilling, stopped.billingStopsOn]).toEqual([true, nyDay(21)]);
    expect((await engagement(engagementId)).pausedAt).toBeNull();

    // Today's period comes before the stop day: it is billed.
    await run();
    expect((await made(scheduleId)).map((i) => day(i.recurringPeriodOn))).toEqual([
      nyDay(-21),
      nyDay(0),
    ]);
    // The recurring invoice says billing stops, and lists no send day from then on.
    let s = await detail(scheduleId);
    expect(s.billingStop).toEqual({ engagementId, service: 'Payroll', stopsOn: nyDay(21) });
    expect(s.upcoming).toEqual([]);
    // Send Now would bill the stopped period: 409, nothing made.
    const now = await t.firm('post', `/recurring/${scheduleId}/send-now`, t.people.ownerA, {});
    expect([now.status, codeOf(now)]).toEqual([409, 'BILLING_STOPPED']);

    // On the stop day the period passes by without an invoice and the schedule moves on.
    await run(noonOn(21));
    expect((await made(scheduleId)).map((i) => day(i.recurringPeriodOn))).toEqual([
      nyDay(-21),
      nyDay(0),
    ]);
    s = await detail(scheduleId);
    expect([s.status, s.nextSendOn, s.occurrences]).toEqual(['ACTIVE', nyDay(42), 2]);
    const skipped = (await audits('recurring_invoice', scheduleId)).filter(
      (a) => a.action === 'recurring_invoice.period_skipped',
    );
    expect(skipped.map((a) => a.metadata)).toEqual([
      expect.objectContaining({
        invoiceId: null,
        periodOn: nyDay(21),
        reason: 'billing_stopped',
        billingStopsOn: nyDay(21),
        nextSendOn: nyDay(42),
      }),
    ]);
    // Its history says why: billing was stopped, no invoice was made for that period.
    const skips = s.history.filter((h) => h.action.startsWith('period_skipped'));
    expect(skips.map((h) => h.action)).toEqual(['period_skipped_billing_stopped']);

    // Resume Billing: the next period bills; the stopped one never does. Invoices already made
    // were not changed.
    const resumed = Engagement.parse(
      expectOk(await engagements('post', `/${engagementId}/billing-stop`, { stop: false })).body,
    );
    expect([resumed.stopFutureBilling, resumed.billingStopsOn]).toEqual([false, null]);
    expect((await detail(scheduleId)).billingStop).toBeNull();
    await run(noonOn(42));
    const invoices = await made(scheduleId);
    expect(invoices.map((i) => day(i.recurringPeriodOn))).toEqual([
      nyDay(-21),
      nyDay(0),
      nyDay(42),
    ]);
    expect(invoices[0]).toMatchObject({ id: first.id, status: 'OPEN', totalCents: PLAN_CENTS });
    expect(
      (await audits('engagement', engagementId))
        .map((a) => a.action)
        .filter((a) => a.startsWith('engagement.billing')),
    ).toEqual(['engagement.billing_stopped', 'engagement.billing_resumed']);
    expect(
      (await audits('engagement', engagementId)).find(
        (a) => a.action === 'engagement.billing_stopped',
      )?.metadata,
    ).toMatchObject({ stopsOn: nyDay(21) });
  });

  it('the default stop day is the recurring invoice next send day; a service pause alone changes no billing', async () => {
    const { clientId, engagementId } = await payrollClient();
    const { scheduleId } = await billed(clientId);

    // Service only: the Payroll service on hold; billing goes on and today's period is billed.
    expectOk(
      await engagements('post', `/${engagementId}/pause`, { reason: 'Client on leave (fake)' }),
    );
    await run();
    expect((await made(scheduleId)).map((i) => day(i.recurringPeriodOn))).toEqual([
      nyDay(-21),
      nyDay(0),
    ]);
    const paused = await engagement(engagementId);
    expect([paused.pausedAt !== null, paused.stopFutureBilling]).toEqual([true, false]);

    // Billing with no day chosen: it stops from the recurring invoice's next send day.
    const stopped = Engagement.parse(
      expectOk(await engagements('post', `/${engagementId}/billing-stop`, { stop: true })).body,
    );
    expect(stopped.billingStopsOn).toBe(nyDay(21));
    // A day in the past is refused.
    const past = await engagements('post', `/${engagementId}/billing-stop`, {
      stop: true,
      stopsOn: nyDay(-1),
    });
    expect([past.status, codeOf(past)]).toEqual([409, 'DATE_IN_PAST']);
  });

  it('a one-time service with no recurring invoice still has no future billing to stop', async () => {
    const res = await engagements('post', `/${t.ids.engagementOne}/billing-stop`, { stop: true });
    expect([res.status, codeOf(res)]).toEqual([409, 'NOT_RECURRING']);
    expect((await engagement(t.ids.engagementOne)).billingSchedule).toBeNull();
  });
});
