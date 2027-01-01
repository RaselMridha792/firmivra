// End-to-end: Invoices & Payments Review 3 database columns (migration
// invoice_links_and_line_packages): tasks.invoice_id and appointments.invoice_id (R11, R06),
// invoice_lines.package_id and recurring_invoice_lines.package_id (R03). The existing task,
// appointment, invoice and recurring endpoints work as before with the columns there: what they
// create leaves them empty, a record that has one set still reads and changes, the link stays, and
// another firm reaches none of it. The screens that set and show them come with R03, R06 and R11.
// Synthetic data only.
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Appointment,
  AppointmentDetail,
  RecurringInvoiceDetail,
  ServicePackage,
  TaskDetail as TaskDetailShape,
} from '@firmivra/types';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

// Strict, so a field the contract does not name fails.
const TaskDetail = z.strictObject(TaskDetailShape.shape);

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
let packageId = '';
beforeAll(async () => {
  t = await startInvoiceApp('t89db');
  packageId = await t.inScope(t.ids.firmA, async (tx) => {
    const p = await tx.servicePackage.create({
      data: {
        businessId: t.ids.firmA,
        name: `Starter plan ${t.run} (fake)`,
        shortDescription: 'Fake package for the invoice line',
      },
    });
    return p.id;
  });
});
afterAll(async () => {
  await t.app.close();
});

type Who = { email: string };
/** Any firm route (`/tasks`, `/appointments/…`), as `who` in firm A or `businessId`. */
const call = async (
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Who,
  body?: object,
  businessId = t.ids.firmA,
): Promise<Response> => {
  const req = request(t.app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('authorization', `Bearer ${await t.tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
};
const expectNotFound = (res: Response) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([404, 'NOT_FOUND']);
const inA = <T>(work: Parameters<typeof t.inScope<T>>[1]) => t.inScope(t.ids.firmA, work);

describe('a task with an invoice (R11 column)', () => {
  it('is created without one; with one set it still reads and changes, and keeps it', async () => {
    const invoice = await t.draft(t.ids.one);
    const created = TaskDetail.parse(
      expectOk(
        await call('post', '/tasks', t.people.ownerA, {
          clientId: t.ids.one,
          title: 'Check the invoice (fake)',
        }),
        201,
      ).body,
    );
    const invoiceOf = () =>
      inA(async (tx) => (await tx.task.findUniqueOrThrow({ where: { id: created.id } })).invoiceId);
    expect(await invoiceOf()).toBeNull();

    await inA((tx) =>
      tx.task.update({ where: { id: created.id }, data: { invoiceId: invoice.id } }),
    );
    const read = TaskDetail.parse(
      expectOk(await call('get', `/tasks/${created.id}`, t.people.ownerA)).body,
    );
    expect(read).toMatchObject({ id: created.id, title: 'Check the invoice (fake)' });
    const changed = TaskDetail.parse(
      expectOk(
        await call('patch', `/tasks/${created.id}`, t.people.ownerA, {
          title: 'Check the invoice again (fake)',
        }),
      ).body,
    );
    expect(changed.title).toBe('Check the invoice again (fake)');
    expect(await invoiceOf()).toBe(invoice.id);
    // The invoice itself reads as before.
    expect(
      Invoice.parse(expectOk(await t.firm('get', `/${invoice.id}`, t.people.ownerA)).body).id,
    ).toBe(invoice.id);
    // Another firm reaches neither.
    expectNotFound(
      await call('get', `/tasks/${created.id}`, t.people.ownerB, undefined, t.ids.firmB),
    );
    expectNotFound(await t.firm('get', `/${invoice.id}`, t.people.ownerB, undefined, t.ids.firmB));
  });
});

describe('an appointment with an invoice (R06 column)', () => {
  it('reads and changes with one set, and keeps it', async () => {
    const invoice = await t.draft(t.ids.one);
    // Written straight to the database, as the appointment tests seed theirs; a fixed far day.
    const startsAt = new Date('2035-03-05T15:00:00.000Z');
    const id = await inA(async (tx) => {
      const a = await tx.appointment.create({
        data: {
          businessId: t.ids.firmA,
          clientId: t.ids.one,
          staffUserId: t.people.ownerA.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          locationKind: 'PHONE',
          bookedByUserId: t.people.ownerA.id,
        },
      });
      expect(a.invoiceId).toBeNull();
      await tx.appointment.update({ where: { id: a.id }, data: { invoiceId: invoice.id } });
      return a.id;
    });
    const invoiceOf = () =>
      inA(async (tx) => (await tx.appointment.findUniqueOrThrow({ where: { id } })).invoiceId);

    const read = AppointmentDetail.parse(
      expectOk(await call('get', `/appointments/${id}`, t.people.ownerA)).body,
    );
    expect(read).toMatchObject({ id, status: 'SCHEDULED', startsAt: startsAt.toISOString() });
    const changed = Appointment.parse(
      expectOk(
        await call('patch', `/appointments/${id}`, t.people.ownerA, {
          locationDetails: '555-0100 (fake)',
        }),
      ).body,
    );
    expect(changed.locationDetails).toBe('555-0100 (fake)');
    expect(await invoiceOf()).toBe(invoice.id);
    const cancelled = Appointment.parse(
      expectOk(await call('post', `/appointments/${id}/cancel`, t.people.ownerA, {})).body,
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(await invoiceOf()).toBe(invoice.id);
    expectNotFound(
      await call('get', `/appointments/${id}`, t.people.ownerB, undefined, t.ids.firmB),
    );
  });
});

describe('invoice lines with a package (R03 columns)', () => {
  const body = (extra: object = {}) => ({
    clientId: t.ids.one,
    lines: [
      { description: 'Starter plan (fake)', unitAmountCents: 25_000 },
      { description: 'Setup (fake)', unitAmountCents: 5_000 },
    ],
    dueOn: nyDay(14),
    ...extra,
  });
  const packagesOf = (invoiceId: string) =>
    inA(async (tx) =>
      (await tx.invoiceLine.findMany({ where: { invoiceId }, orderBy: { sortOrder: 'asc' } })).map(
        (l) => l.packageId,
      ),
    );

  it('an invoice is created with none; with one set it still reads, lists and totals the same', async () => {
    const created = Invoice.parse(expectOk(await t.firm('post', '', t.people.ownerA, body())).body);
    expect(await packagesOf(created.id)).toEqual([null, null]);

    await inA((tx) =>
      tx.invoiceLine.update({
        where: { id: created.lines[0]!.id },
        data: { packageId, itemName: 'Starter plan (fake)' },
      }),
    );
    const read = Invoice.parse(
      expectOk(await t.firm('get', `/${created.id}`, t.people.ownerA)).body,
    );
    expect(read.lines.map((l) => [l.description, l.amountCents])).toEqual([
      ['Starter plan (fake)', 25_000],
      ['Setup (fake)', 5_000],
    ]);
    expect(read.totalCents).toBe(created.totalCents);
    expect(await packagesOf(created.id)).toEqual([packageId, null]);
    const listed = expectOk(await t.firm('get', '', t.people.ownerA)).body as {
      items: { id: string }[];
    };
    expect(listed.items.map((i) => i.id)).toContain(created.id);

    // The package reads in the catalog as before, in its own firm only.
    const pkg = ServicePackage.parse(
      expectOk(await call('get', `/catalog/packages/${packageId}`, t.people.ownerA)).body,
    );
    expect(pkg.id).toBe(packageId);
    expectNotFound(
      await call('get', `/catalog/packages/${packageId}`, t.people.ownerB, undefined, t.ids.firmB),
    );
    expectNotFound(await t.firm('get', `/${created.id}`, t.people.ownerB, undefined, t.ids.firmB));
  });

  it('a recurring invoice keeps its schedule lines with none; with one set the schedule still reads', async () => {
    const draft = Invoice.parse(
      expectOk(
        await t.firm('post', '', t.people.ownerA, body({ recurring: { frequency: 'MONTHLY' } })),
      ).body,
    );
    const scheduleId = draft.recurring!.id;
    const lines = () =>
      inA((tx) =>
        tx.recurringInvoiceLine.findMany({
          where: { recurringInvoiceId: scheduleId },
          orderBy: { sortOrder: 'asc' },
          select: { id: true, description: true, packageId: true },
        }),
      );
    const before = await lines();
    expect(before.map((l) => [l.description, l.packageId])).toEqual([
      ['Starter plan (fake)', null],
      ['Setup (fake)', null],
    ]);

    await inA((tx) =>
      tx.recurringInvoiceLine.update({ where: { id: before[0]!.id }, data: { packageId } }),
    );
    const read = RecurringInvoiceDetail.parse(
      expectOk(await t.firm('get', `/recurring/${scheduleId}`, t.people.ownerA)).body,
    );
    expect(read.id).toBe(scheduleId);
    expect((await lines()).map((l) => l.packageId)).toEqual([packageId, null]);
    expectNotFound(
      await t.firm('get', `/recurring/${scheduleId}`, t.people.ownerB, undefined, t.ids.firmB),
    );
  });
});
