// Invoices & Payments Review 3 (Dec 24, the lead's approval; migration
// invoice_links_and_line_packages): a task and an appointment can name the invoice they are about
// (R11, R06), and an invoice line or a recurring line the package it came from (R03). Each is one
// of the firm's own (composite same-firm key) and RESTRICT on delete. Runs as the app role under
// RLS; the catalog checks and the deletes as the owner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const asOwner = <T>(businessId: string, work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(owner, { kind: 'business', businessId }, work);
const FOREIGN_KEY = /foreign key|23503/i;

let n = 0;
const invoice = async (firm: 'A' | 'B' = 'A') => {
  const [scope, businessId, clientId] =
    firm === 'A' ? [A(), f.firmA, f.clientA] : [B(), f.firmB, f.clientB];
  return (await scope.invoice.create({ data: { businessId, clientId, number: `INV-T89-${++n}` } }))
    .id;
};
const pkg = async (firm: 'A' | 'B' = 'A') => {
  const [scope, businessId] = firm === 'A' ? [A(), f.firmA] : [B(), f.firmB];
  return (
    await scope.servicePackage.create({
      data: { businessId, name: `Starter plan ${++n} (fake)`, shortDescription: 'Fake package' },
    })
  ).id;
};
const task = (data: Record<string, unknown> = {}) =>
  A().task.create({
    data: { businessId: f.firmA, clientId: f.clientA, title: 'Follow up (fake)', ...data },
    select: { id: true, invoiceId: true },
  });
let nextHour = 0;
const appointment = (data: Record<string, unknown> = {}) => {
  const startsAt = new Date(Date.UTC(2034, 0, 1) + nextHour++ * 7_200_000);
  return A().appointment.create({
    data: {
      businessId: f.firmA,
      staffUserId: f.memberA,
      clientId: f.clientA,
      locationKind: 'VIDEO',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      ...data,
    },
    select: { id: true, invoiceId: true },
  });
};
const line = (invoiceId: string, data: Record<string, unknown> = {}) =>
  A().invoiceLine.create({
    data: {
      businessId: f.firmA,
      invoiceId,
      description: 'Starter plan (fake)',
      unitAmountCents: 25_000,
      ...data,
    },
  });
const schedule = async () =>
  (
    await A().recurringInvoice.create({
      data: {
        businessId: f.firmA,
        clientId: f.clientA,
        name: `Monthly plan ${++n} (fake)`,
        frequency: 'MONTHLY',
        startOn: new Date('2026-11-01T00:00:00Z'),
        nextSendOn: new Date('2026-11-01T00:00:00Z'),
      },
    })
  ).id;
const recurringLine = (recurringInvoiceId: string, data: Record<string, unknown> = {}) =>
  A().recurringInvoiceLine.create({
    data: {
      businessId: f.firmA,
      recurringInvoiceId,
      description: 'Starter plan (fake)',
      unitAmountCents: 25_000,
      ...data,
    },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 't89db');
});
afterAll(async () => {
  await Promise.all([owner.$disconnect(), db.disconnect()]);
});

describe('the migration', () => {
  const COLUMNS = [
    ['tasks', 'invoice_id', 'invoices'],
    ['appointments', 'invoice_id', 'invoices'],
    ['invoice_lines', 'package_id', 'service_packages'],
    ['recurring_invoice_lines', 'package_id', 'service_packages'],
  ] as const;

  it('adds four nullable uuid columns with no default', async () => {
    const rows = await owner.$queryRawUnsafe<
      { t: string; c: string; nullable: string; type: string; def: string | null }[]
    >(
      `SELECT table_name AS t, column_name AS c, is_nullable AS nullable, data_type AS type,
              column_default AS def
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND (table_name, column_name) IN (${COLUMNS.map(([t, c]) => `('${t}', '${c}')`).join(', ')})
        ORDER BY table_name`,
    );
    expect(rows).toEqual(
      [...COLUMNS]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([t, c]) => ({ t, c, nullable: 'YES', type: 'uuid', def: null })),
    );
  });

  it('keys each to the same firm, RESTRICT on delete, with an index on (business_id, column)', async () => {
    for (const [table, column, target] of COLUMNS) {
      const keys = await owner.$queryRawUnsafe<{ def: string; ondelete: string }[]>(
        `SELECT pg_get_constraintdef(oid) AS def, confdeltype::text AS ondelete
           FROM pg_constraint
          WHERE conname = '${table}_business_id_${column}_fkey' AND conrelid = '${table}'::regclass`,
      );
      expect(keys, table).toHaveLength(1);
      expect(keys[0]!.ondelete, table).toBe('r');
      expect(keys[0]!.def, table).toContain(
        `FOREIGN KEY (business_id, ${column}) REFERENCES ${target}(business_id, id)`,
      );
      const indexes = await owner.$queryRawUnsafe<{ indexdef: string }[]>(
        `SELECT indexdef FROM pg_indexes
          WHERE schemaname = current_schema() AND tablename = '${table}'
            AND indexname = '${table}_business_id_${column}_idx'`,
      );
      expect(indexes, table).toHaveLength(1);
      expect(indexes[0]!.indexdef, table).toContain(`(business_id, ${column})`);
    }
  });
});

describe('a task and an appointment name their invoice', () => {
  it('start with none, link one of the firm’s invoices, and clear it again', async () => {
    const mine = await invoice();
    const t = await task();
    const a = await appointment();
    expect([t.invoiceId, a.invoiceId]).toEqual([null, null]);

    await A().task.update({ where: { id: t.id }, data: { invoiceId: mine } });
    await A().appointment.update({ where: { id: a.id }, data: { invoiceId: mine } });
    // The invoice reads its tasks and appointments back.
    const linked = await A().invoice.findUniqueOrThrow({
      where: { id: mine },
      select: { tasks: { select: { id: true } }, appointments: { select: { id: true } } },
    });
    expect(linked).toEqual({ tasks: [{ id: t.id }], appointments: [{ id: a.id }] });
    expect((await task({ invoiceId: mine })).invoiceId).toBe(mine);
    expect((await appointment({ invoiceId: mine })).invoiceId).toBe(mine);

    await A().task.update({ where: { id: t.id }, data: { invoiceId: null } });
    await A().appointment.update({ where: { id: a.id }, data: { invoiceId: null } });
    await expect(
      A().task.findUniqueOrThrow({ where: { id: t.id }, select: { invoiceId: true } }),
    ).resolves.toEqual({ invoiceId: null });
    await expect(
      A().appointment.findUniqueOrThrow({ where: { id: a.id }, select: { invoiceId: true } }),
    ).resolves.toEqual({ invoiceId: null });
  });

  it("refuse another firm's invoice and one that does not exist", async () => {
    const theirs = await invoice('B');
    for (const invoiceId of [theirs, randomUUID()]) {
      expect(await failure(task({ invoiceId }))).toMatch(FOREIGN_KEY);
      expect(await failure(appointment({ invoiceId }))).toMatch(FOREIGN_KEY);
    }
    const t = await task();
    const a = await appointment();
    expect(
      await failure(A().task.update({ where: { id: t.id }, data: { invoiceId: theirs } })),
    ).toMatch(FOREIGN_KEY);
    expect(
      await failure(A().appointment.update({ where: { id: a.id }, data: { invoiceId: theirs } })),
    ).toMatch(FOREIGN_KEY);
    // The other firm sees neither the records nor a way to them through its own invoice.
    await expect(B().task.findMany({ where: { id: t.id } })).resolves.toEqual([]);
    await expect(B().appointment.findMany({ where: { id: a.id } })).resolves.toEqual([]);
    await expect(
      B().invoice.findUniqueOrThrow({
        where: { id: theirs },
        select: { tasks: true, appointments: true },
      }),
    ).resolves.toEqual({ tasks: [], appointments: [] });
  });

  it('keep the invoice from being deleted while they name it', async () => {
    const forTask = await invoice();
    const forAppointment = await invoice();
    const t = await task({ invoiceId: forTask });
    const a = await appointment({ invoiceId: forAppointment });
    const remove = (id: string) =>
      failure(
        asOwner(f.firmA, (tx) => tx.$executeRawUnsafe(`DELETE FROM invoices WHERE id = '${id}'`)),
      );
    expect(await remove(forTask)).toMatch(/tasks_business_id_invoice_id_fkey/);
    expect(await remove(forAppointment)).toMatch(/appointments_business_id_invoice_id_fkey/);
    await expect(
      A().task.findUniqueOrThrow({ where: { id: t.id }, select: { invoiceId: true } }),
    ).resolves.toEqual({ invoiceId: forTask });
    await expect(
      A().appointment.findUniqueOrThrow({ where: { id: a.id }, select: { invoiceId: true } }),
    ).resolves.toEqual({ invoiceId: forAppointment });
  });
});

describe('an invoice line and a recurring line name their package', () => {
  it('start with none, link one of the firm’s packages, and keep the name snapshot', async () => {
    const plan = await pkg();
    const inv = await invoice();
    const plain = await line(inv);
    expect(plain).toMatchObject({ packageId: null, itemName: null });
    const fromPlan = await line(inv, { packageId: plan, itemName: 'Starter plan (fake)' });
    expect(fromPlan).toMatchObject({ packageId: plan, itemName: 'Starter plan (fake)' });

    const sched = await schedule();
    expect(await recurringLine(sched)).toMatchObject({ packageId: null });
    const repeating = await recurringLine(sched, {
      packageId: plan,
      itemName: 'Starter plan (fake)',
    });
    expect(repeating).toMatchObject({ packageId: plan, itemName: 'Starter plan (fake)' });

    // A later rename of the package never rewrites a line.
    await A().servicePackage.update({ where: { id: plan }, data: { name: `Renamed ${++n}` } });
    await expect(
      A().servicePackage.findUniqueOrThrow({
        where: { id: plan },
        select: {
          invoiceLines: { select: { id: true, itemName: true } },
          recurringLines: { select: { id: true, itemName: true } },
        },
      }),
    ).resolves.toEqual({
      invoiceLines: [{ id: fromPlan.id, itemName: 'Starter plan (fake)' }],
      recurringLines: [{ id: repeating.id, itemName: 'Starter plan (fake)' }],
    });
    // The database still keeps the invoice's totals from its lines.
    await expect(
      A().invoice.findUniqueOrThrow({ where: { id: inv }, select: { subtotalCents: true } }),
    ).resolves.toEqual({ subtotalCents: 50_000 });

    await A().invoiceLine.update({ where: { id: fromPlan.id }, data: { packageId: null } });
    await A().recurringInvoiceLine.update({
      where: { id: repeating.id },
      data: { packageId: null },
    });
    await expect(
      A().servicePackage.findUniqueOrThrow({
        where: { id: plan },
        select: { invoiceLines: true, recurringLines: true },
      }),
    ).resolves.toEqual({ invoiceLines: [], recurringLines: [] });
  });

  it("refuse another firm's package and one that does not exist", async () => {
    const theirs = await pkg('B');
    const inv = await invoice();
    const sched = await schedule();
    for (const packageId of [theirs, randomUUID()]) {
      expect(await failure(line(inv, { packageId }))).toMatch(FOREIGN_KEY);
      expect(await failure(recurringLine(sched, { packageId }))).toMatch(FOREIGN_KEY);
    }
    const mine = await line(inv);
    expect(
      await failure(
        A().invoiceLine.update({ where: { id: mine.id }, data: { packageId: theirs } }),
      ),
    ).toMatch(FOREIGN_KEY);
    await expect(
      B().servicePackage.findUniqueOrThrow({
        where: { id: theirs },
        select: { invoiceLines: true, recurringLines: true },
      }),
    ).resolves.toEqual({ invoiceLines: [], recurringLines: [] });
    await expect(B().invoiceLine.findMany({ where: { id: mine.id } })).resolves.toEqual([]);
  });

  it('keep the package from being deleted while a line names it; a free one can go', async () => {
    const onInvoice = await pkg();
    const onSchedule = await pkg();
    const free = await pkg();
    await line(await invoice(), { packageId: onInvoice });
    await recurringLine(await schedule(), { packageId: onSchedule });
    const remove = (id: string) =>
      failure(
        asOwner(f.firmA, (tx) =>
          tx.$executeRawUnsafe(`DELETE FROM service_packages WHERE id = '${id}'`),
        ),
      );
    expect(await remove(onInvoice)).toMatch(/invoice_lines_business_id_package_id_fkey/);
    expect(await remove(onSchedule)).toMatch(/recurring_invoice_lines_business_id_package_id_fkey/);
    expect(await remove(free)).toBe('');
    await expect(
      A().servicePackage.findMany({
        where: { id: { in: [onInvoice, onSchedule, free] } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      }),
    ).resolves.toEqual([{ id: onInvoice }, { id: onSchedule }]);
  });
});
