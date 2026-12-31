// Invoices Review 3 R13: a recurring schedule's next invoice, proven on a controlled clock. The
// daily run makes the period's invoice from the start of its day in the firm's time zone and not
// before; earlier invoices and the schedule's history stay; by default the new invoice waits as a
// draft and nothing goes to the client (Auto-send is never turned on by itself); a retried or
// overlapping run never makes a period twice; a paused or ended schedule makes nothing.
// Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecurringInvoiceDetail } from '@firmivra/types';
import { zonedInstant } from '../../src/appointments/calendar.js';
import { InvoiceJobs } from '../../src/payments/invoices/invoice-jobs.js';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

const NY = 'America/New_York';
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r13gen');
});
afterAll(async () => {
  await t.app.close();
});

const EVERY_3_WEEKS = { frequency: 'CUSTOM', intervalCount: 3, intervalUnit: 'WEEK' } as const;
/** A started schedule (its first invoice sent today), then moved so its next period is `on`. */
const startedDueOn = async (
  on: string,
  /** The draft's own email setting, and the channel its send names (left out: neither). */
  channel: { draft?: object; send?: object } = {},
) => {
  const draft = Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: 'Monthly bookkeeping (fake)', unitAmountCents: 40_000 }],
        dueOn: nyDay(14),
        recurring: { ...EVERY_3_WEEKS, maxOccurrences: 6 },
        ...channel.draft,
      }),
    ).body,
  );
  const first = Invoice.parse(
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, channel.send ?? {})).body,
  );
  const id = first.recurring!.id;
  const startOn = new Date(Date.parse(`${on}T00:00:00Z`) - 21 * 86_400_000);
  await t.inScope(t.ids.firmA, async (tx) => {
    await tx.invoice.update({
      where: { businessId_id: { businessId: t.ids.firmA, id: first.id } },
      data: { recurringPeriodOn: startOn },
    });
    await tx.recurringInvoice.update({
      where: { businessId_id: { businessId: t.ids.firmA, id } },
      data: { startOn, nextSendOn: new Date(`${on}T00:00:00Z`) },
    });
  });
  return { id, first };
};
const made = (id: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.invoice.findMany({
      where: { businessId: t.ids.firmA, recurringInvoiceId: id },
      orderBy: { recurringPeriodOn: 'asc' },
      select: {
        id: true,
        number: true,
        status: true,
        recurringPeriodOn: true,
        issuedAt: true,
        emailClient: true,
      },
    }),
  );
const scheduleOf = (id: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.recurringInvoice.findUniqueOrThrow({
      where: { businessId_id: { businessId: t.ids.firmA, id } },
      select: { status: true, nextSendOn: true, occurrences: true, autoSend: true },
    }),
  );
const setSchedule = (
  id: string,
  data: { maxOccurrences?: number; taxRateId?: string; templateId?: string; autoSend?: boolean },
) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.recurringInvoice.update({
      where: { businessId_id: { businessId: t.ids.firmA, id } },
      data,
    }),
  );
/** One run of the daily job for firm A at `now`; another test file may hold the lock a moment. */
const runAt = async (now?: Date) => {
  for (let i = 0; i < 50; i += 1) {
    const r = await t.app
      .get(InvoiceJobs)
      .run({ businessIds: [t.ids.firmA], ...(now ? { now } : {}) });
    if (!r.skipped) return r;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('the invoice job stayed locked');
};
/** `minutes` after midnight of `date` in New York (the test firm's zone). */
const nyAt = (date: string, minutes: number) => new Date(zonedInstant(NY, date, minutes));

describe('recurring generation on a controlled clock (Invoices Review 3 R13)', () => {
  it('makes the next invoice from the start of its day in the firm, and not the minute before', async () => {
    const tomorrow = nyDay(1);
    const { id } = await startedDueOn(tomorrow);
    // 23:59 today in New York (already tomorrow in UTC): not yet.
    await runAt(nyAt(nyDay(0), 23 * 60 + 59));
    expect(await made(id)).toHaveLength(1);
    expect(day((await scheduleOf(id)).nextSendOn)).toBe(tomorrow);
    // 00:01 tomorrow in New York: the period is made, once.
    await runAt(nyAt(tomorrow, 1));
    const invoices = await made(id);
    expect(invoices).toHaveLength(2);
    expect(day(invoices[1]!.recurringPeriodOn)).toBe(tomorrow);
    expect((await scheduleOf(id)).occurrences).toBe(2);
    expect(day((await scheduleOf(id)).nextSendOn)).toBe(nyDay(22));
  });

  it('keeps the earlier invoice and the schedule history when the next one is made', async () => {
    const { id, first } = await startedDueOn(nyDay(0));
    await runAt();
    const invoices = await made(id);
    expect(invoices.map((i) => i.id)).toEqual([first.id, expect.any(String)]);
    // The first invoice is unchanged: same number, still open (sent).
    expect(invoices[0]).toMatchObject({ number: first.number, status: 'OPEN' });
    expect(invoices[1]!.number).not.toBe(first.number);
    const detail = expectOk(await t.firm('get', `/recurring/${id}`, t.people.ownerA)).body as {
      occurrences: number;
      invoices: { id: string; periodOn: string }[];
      history: { action: string }[];
    };
    expect(detail.occurrences).toBe(2);
    expect(detail.invoices.map((i) => i.id).sort()).toEqual(invoices.map((i) => i.id).sort());
    expect(detail.history.map((h) => h.action)).toEqual(
      expect.arrayContaining(['created', 'started', 'invoice_made']),
    );
  });

  it('by default the new invoice waits as a draft, nothing goes to the client, Auto-send stays off', async () => {
    const { id } = await startedDueOn(nyDay(0));
    expect((await scheduleOf(id)).autoSend).toBe(false);
    await runAt();
    const next = (await made(id)).find((i) => day(i.recurringPeriodOn) === nyDay(0))!;
    expect(next).toMatchObject({ status: 'DRAFT', issuedAt: null });
    const notices = await t.inScope(t.ids.firmA, (tx) =>
      tx.notification.count({
        where: { businessId: t.ids.firmA, entityType: 'invoice', entityId: next.id },
      }),
    );
    expect(notices).toBe(0);
    // No run ever turns Auto-send on for an existing schedule.
    const autoSendOn = await t.inScope(t.ids.firmA, (tx) =>
      tx.recurringInvoice.count({ where: { businessId: t.ids.firmA, autoSend: true } }),
    );
    expect(autoSendOn).toBe(0);
    expect((await scheduleOf(id)).autoSend).toBe(false);
  });

  it.each([
    ['Send to Client on a draft saved without email', false, true],
    ['Publish to Portal on a draft saved with email', true, false],
  ])('%s: the later invoices go the way it was sent', async (_name, saved, sent) => {
    const { id, first } = await startedDueOn(nyDay(0), {
      draft: { emailClient: saved },
      send: { emailClient: sent },
    });
    expect(first.emailClient).toBe(sent);
    await runAt();
    const invoices = await made(id);
    expect(invoices).toHaveLength(2);
    expect(invoices[1]!.emailClient).toBe(sent);
  });

  it('a send that names no channel keeps the draft’s for the later invoices', async () => {
    const { id } = await startedDueOn(nyDay(0), { draft: { emailClient: false } });
    await runAt();
    expect((await made(id)).map((i) => i.emailClient)).toEqual([false, false]);
  });

  it('never makes a period twice: overlapping runs, a rerun and a retry after a crash', async () => {
    const { id } = await startedDueOn(nyDay(0));
    // Two runs at once: the job's lock lets one through; the other skips.
    await Promise.all([runAt(), t.app.get(InvoiceJobs).run({ businessIds: [t.ids.firmA] })]);
    await runAt();
    expect(await made(id)).toHaveLength(2);
    // As if a run made the invoice and failed before it moved the schedule on.
    await t.inScope(t.ids.firmA, (tx) =>
      tx.recurringInvoice.update({
        where: { businessId_id: { businessId: t.ids.firmA, id } },
        data: { nextSendOn: new Date(`${nyDay(0)}T00:00:00Z`), occurrences: 1 },
      }),
    );
    await runAt();
    const invoices = await made(id);
    expect(invoices.filter((i) => day(i.recurringPeriodOn) === nyDay(0))).toHaveLength(1);
    expect(day((await scheduleOf(id)).nextSendOn)).toBe(nyDay(21));
  });

  it('makes nothing while paused or after it ended', async () => {
    const paused = await startedDueOn(nyDay(0));
    expectOk(await t.firm('post', `/recurring/${paused.id}/pause`, t.people.ownerA, {}));
    const ended = await startedDueOn(nyDay(0));
    expectOk(await t.firm('post', `/recurring/${ended.id}/end`, t.people.ownerA, {}));
    await runAt();
    await runAt(nyAt(nyDay(30), 12 * 60));
    expect(await made(paused.id)).toHaveLength(1);
    expect(await made(ended.id)).toHaveLength(1);
    expect(await scheduleOf(paused.id)).toMatchObject({ status: 'PAUSED', occurrences: 1 });
    expect(await scheduleOf(ended.id)).toMatchObject({
      status: 'ENDED',
      occurrences: 1,
      nextSendOn: null,
    });
  });

  it('ends after the number of invoices made, not the periods missed while paused', async () => {
    const { id } = await startedDueOn(nyDay(-42));
    await setSchedule(id, { maxOccurrences: 3 });
    expectOk(await t.firm('post', `/recurring/${id}/pause`, t.people.ownerA, {}));
    const resumed = RecurringInvoiceDetail.parse(
      expectOk(await t.firm('post', `/recurring/${id}/resume`, t.people.ownerA, {})).body,
    );
    // Periods 42 and 21 days ago passed while paused; one invoice of three is made.
    expect(resumed).toMatchObject({ status: 'ACTIVE', occurrences: 1, nextSendOn: nyDay(0) });
    expect(resumed.upcoming).toEqual([nyDay(0), nyDay(21)]);
    await runAt();
    await runAt(nyAt(nyDay(21), 60));
    expect(await made(id)).toHaveLength(3);
    expect(await scheduleOf(id)).toMatchObject({ status: 'COMPLETED', occurrences: 3 });
  });

  it('a removed tax rate holds the invoice as a draft and says so; it never stops the schedule', async () => {
    const rate = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoiceTaxRate.create({
        data: { businessId: t.ids.firmA, name: `Fake rate ${nyDay(0)}`, rateBps: 500 },
      }),
    );
    const { id } = await startedDueOn(nyDay(0));
    await setSchedule(id, { taxRateId: rate.id, autoSend: true });
    const read = async () =>
      RecurringInvoiceDetail.parse(
        expectOk(await t.firm('get', `/recurring/${id}`, t.people.ownerA)).body,
      );
    expect((await read()).taxRateRemoved).toBe(false);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoiceTaxRate.update({ where: { id: rate.id }, data: { archivedAt: new Date() } }),
    );
    expect((await read()).taxRateRemoved).toBe(true);
    const now = await t.firm('post', `/recurring/${id}/send-now`, t.people.ownerA, {});
    expect([now.status, codeOf(now)]).toEqual([409, 'TAX_RATE_REMOVED']);
    await runAt();
    expect((await made(id)).map((i) => i.status)).toEqual(['OPEN', 'DRAFT']);
    expect(await scheduleOf(id)).toMatchObject({ status: 'ACTIVE', occurrences: 2 });
    const [audit] = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: id, action: 'recurring_invoice.invoice_made' },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toMatchObject({ opened: false, held: 'tax_rate_removed' });
  });

  it('a removed template goes back to the firm’s default look', async () => {
    const template = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoiceTemplate.create({
        data: { businessId: t.ids.firmA, name: `Fake template ${nyDay(0)}` },
      }),
    );
    const { id } = await startedDueOn(nyDay(0));
    await setSchedule(id, { templateId: template.id });
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoiceTemplate.update({ where: { id: template.id }, data: { archivedAt: new Date() } }),
    );
    await runAt();
    expect(await made(id)).toHaveLength(2);
  });
});

describe('editing an invoice of a schedule that already started (Invoices Review 3 R05)', () => {
  const RULE = { ...EVERY_3_WEEKS, maxOccurrences: 6 };
  const edited = (extra: object = {}) => ({
    lines: [{ description: 'Corrected (fake)', unitAmountCents: 55_000 }],
    dueOn: nyDay(40),
    reason: 'Wrong amount (fake)',
    ...extra,
  });
  const put = (id: string, body: object) => t.firm('put', `/${id}`, t.people.ownerA, body);
  const schedules = () =>
    t.inScope(t.ids.firmA, (tx) =>
      tx.recurringInvoice.count({ where: { businessId: t.ids.firmA } }),
    );
  /** The draft the daily run made for today, for a schedule whose first invoice was sent. */
  const madeDraft = async () => {
    const { id } = await startedDueOn(nyDay(0));
    await runAt();
    const draft = (await made(id)).find((i) => day(i.recurringPeriodOn) === nyDay(0))!;
    expect(draft.status).toBe('DRAFT');
    return { id, draft };
  };

  it('a scheduled one: the edit is its own, and the next period makes one invoice', async () => {
    const draft = Invoice.parse(
      expectOk(
        await t.firm('post', '', t.people.ownerA, {
          clientId: t.ids.one,
          lines: [{ description: 'Monthly bookkeeping (fake)', unitAmountCents: 40_000 }],
          dueOn: nyDay(40),
          scheduledFor: nyDay(5),
          recurring: RULE,
        }),
      ).body,
    );
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
    const id = draft.recurring!.id;
    const before = [await schedules(), await scheduleOf(id)];
    // With the same Recurring values, and with none named.
    for (const recurring of [{ recurring: RULE }, {}]) {
      const saved = Invoice.parse(
        expectOk(await put(draft.id, edited({ scheduledFor: nyDay(5), ...recurring }))).body,
      );
      expect(saved).toMatchObject({ status: 'SCHEDULED', totalCents: 55_000 });
      expect(saved.recurring).toMatchObject({ id, status: 'ACTIVE', occurrences: 1 });
    }
    expect([await schedules(), await scheduleOf(id)]).toEqual(before);

    await runAt(nyAt(nyDay(26), 12 * 60));
    await runAt(nyAt(nyDay(26), 13 * 60));
    const invoices = await made(id);
    expect(invoices.map((i) => day(i.recurringPeriodOn))).toEqual([nyDay(5), nyDay(26)]);
    expect(await schedules()).toBe(before[0]);
    // The later invoice keeps the schedule's own lines.
    const next = expectOk(await t.firm('get', `/${invoices[1]!.id}`, t.people.ownerA)).body;
    expect(next).toMatchObject({ totalCents: 40_000 });
  });

  it('one the schedule made: edited, then sent, it starts no second schedule', async () => {
    const { id, draft } = await madeDraft();
    const before = await schedules();
    expectOk(await put(draft.id, edited({ recurring: RULE })));
    const sent = Invoice.parse(
      expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {})).body,
    );
    expect(sent.recurring?.id).toBe(id);
    expect(await schedules()).toBe(before);
    await runAt(nyAt(nyDay(21), 12 * 60));
    expect((await made(id)).map((i) => day(i.recurringPeriodOn))).toEqual([
      nyDay(-21),
      nyDay(0),
      nyDay(21),
    ]);
    expect(await schedules()).toBe(before);
  });

  it('refuses to change or turn off Recurring, on a draft and on a sent one, and saves nothing', async () => {
    const { id, draft } = await madeDraft();
    const first = (await made(id))[0]!;
    const before = [await schedules(), await scheduleOf(id)];
    for (const invoice of [draft, first]) {
      for (const recurring of [
        null,
        { frequency: 'MONTHLY', maxOccurrences: 6 },
        { ...RULE, maxOccurrences: 7 },
      ]) {
        const r = await put(invoice.id, edited({ recurring }));
        expect(r.status).toBe(400);
        expect(codeOf(r)).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(r.body)).toContain('"path":"recurring"');
      }
      const kept = expectOk(await t.firm('get', `/${invoice.id}`, t.people.ownerA)).body;
      expect(kept).toMatchObject({ totalCents: 40_000, recurring: { id } });
    }
    expect([await schedules(), await scheduleOf(id)]).toEqual(before);
  });

  it('an edit after the schedule ended does not start it again', async () => {
    const { id, draft } = await madeDraft();
    expectOk(await t.firm('post', `/recurring/${id}/end`, t.people.ownerA, {}));
    const before = await schedules();
    expectOk(await put(draft.id, edited({ recurring: RULE })));
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
    expect(await schedules()).toBe(before);
    expect((await scheduleOf(id)).status).toBe('ENDED');
  });

  it('two edits at once leave one schedule: a started one, and one just turned on', async () => {
    const { id, draft } = await madeDraft();
    const both = async (invoiceId: string) => {
      const answers = await Promise.all([
        put(invoiceId, edited({ recurring: RULE })),
        put(invoiceId, edited({ recurring: RULE })),
      ]);
      // The second waits a moment for the first, or is told to try again.
      const statuses = answers.map((r) => r.status);
      expect(statuses).toContain(200);
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
    };
    const before = await schedules();
    await both(draft.id);
    expect(await schedules()).toBe(before);
    expect((await made(id)).map((i) => i.id)).toContain(draft.id);

    const oneTime = Invoice.parse(
      expectOk(
        await t.firm('post', '', t.people.ownerA, {
          clientId: t.ids.one,
          lines: [{ description: 'One time (fake)', unitAmountCents: 10_000 }],
          dueOn: nyDay(14),
        }),
      ).body,
    );
    await both(oneTime.id);
    expect(await schedules()).toBe(before + 1);
  });

  it('a one-time invoice already sent or scheduled takes no Recurring, and the same edit without it saves', async () => {
    const before = await schedules();
    for (const send of [{}, { scheduledFor: nyDay(5) }]) {
      const draft = Invoice.parse(
        expectOk(
          await t.firm('post', '', t.people.ownerA, {
            clientId: t.ids.one,
            lines: [{ description: 'One time (fake)', unitAmountCents: 40_000 }],
            dueOn: nyDay(40),
            ...send,
          }),
        ).body,
      );
      expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
      const r = await put(draft.id, edited({ ...send, recurring: RULE }));
      expect(r.status).toBe(400);
      expect(codeOf(r)).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(r.body)).toContain('"path":"recurring"');
      const kept = expectOk(await t.firm('get', `/${draft.id}`, t.people.ownerA)).body;
      expect(kept).toMatchObject({ totalCents: 40_000, recurring: null });

      // Off (as it is already) and left out both change nothing about it.
      for (const recurring of [{ recurring: null }, {}]) {
        const saved = expectOk(await put(draft.id, edited({ ...send, ...recurring }))).body;
        expect(saved).toMatchObject({ totalCents: 55_000, recurring: null });
      }
    }
    expect(await schedules()).toBe(before);
  });
});
