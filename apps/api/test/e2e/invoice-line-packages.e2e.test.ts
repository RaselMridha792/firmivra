// Invoices Review 3 R03: an invoice line can bill one of the firm's packages or plans (Services &
// Pricing), for any client, whatever the client is assigned. The line keeps the reference and the
// name the package had then; a draft, archived or another firm's package is 404 and nothing is
// saved. A recurring invoice bills the same package each time. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MyInvoiceDetail } from '@firmivra/types';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
const pkg = { active: '', draft: '', archived: '', other: '' };
const NAME = () => `Fake Starter Package ${t.run}`;

beforeAll(async () => {
  t = await startInvoiceApp('r03pkg');
  const make = (businessId: string, name: string, extra: object = {}) =>
    t.inScope(businessId, async (tx) => {
      const row = await tx.servicePackage.create({
        data: {
          businessId,
          name,
          shortDescription: 'A fake package',
          status: 'ACTIVE',
          packagePriceCents: 7_700,
          ...extra,
        },
        select: { id: true },
      });
      return row.id;
    });
  pkg.active = await make(t.ids.firmA, NAME());
  pkg.draft = await make(t.ids.firmA, `Fake Draft Package ${t.run}`, { status: 'DRAFT' });
  pkg.archived = await make(t.ids.firmA, `Fake Old Package ${t.run}`, {
    status: 'INACTIVE',
    archivedAt: new Date(),
  });
  pkg.other = await make(t.ids.firmB, `Fake Other Firm Package ${t.run}`);
});
afterAll(async () => {
  await t.app.close();
});

const body = (packageId: string | null, extra: object = {}) => ({
  // Client two has no service or package assigned: any of the firm's packages can be billed.
  clientId: t.ids.two,
  lines: [
    { description: `${NAME()} — A fake package`, unitAmountCents: 7_700, packageId },
    { description: 'Custom item (fake)', unitAmountCents: 2_500 },
  ],
  dueOn: nyDay(14),
  ...extra,
});
const create = async (packageId: string | null, extra: object = {}) =>
  Invoice.parse(expectOk(await t.firm('post', '', t.people.ownerA, body(packageId, extra))).body);
const storedLines = (invoiceId: string) =>
  t.inScope(t.ids.firmA, (tx) =>
    tx.invoiceLine.findMany({
      where: { invoiceId },
      orderBy: { sortOrder: 'asc' },
      select: { packageId: true, itemName: true, unitAmountCents: true },
    }),
  );
const count = () =>
  t.inScope(t.ids.firmA, (tx) => tx.invoice.count({ where: { businessId: t.ids.firmA } }));

describe('packages and plans on invoice lines (R03)', () => {
  it('bills an active package for a client not assigned to it, and keeps the reference', async () => {
    const invoice = await create(pkg.active);
    expect(invoice.lines.map((l) => l.package)).toEqual([{ id: pkg.active, name: NAME() }, null]);
    expect(invoice.lines[0]).toMatchObject({ unitAmountCents: 7_700, amountCents: 7_700 });
    expect(invoice.totalCents).toBe(10_200);
    expect(await storedLines(invoice.id)).toEqual([
      { packageId: pkg.active, itemName: NAME(), unitAmountCents: 7_700 },
      { packageId: null, itemName: null, unitAmountCents: 2_500 },
    ]);
  });

  it('keeps the name and price the line was written with after the package changes', async () => {
    const invoice = await create(pkg.active);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.servicePackage.update({
        where: { businessId_id: { businessId: t.ids.firmA, id: pkg.active } },
        data: { name: `Renamed ${t.run}`, packagePriceCents: 9_900 },
      }),
    );
    try {
      const read = Invoice.parse(
        expectOk(await t.firm('get', `/${invoice.id}`, t.people.ownerA)).body,
      );
      expect(read.lines[0]?.package).toEqual({ id: pkg.active, name: NAME() });
      expect(read.lines[0]?.unitAmountCents).toBe(7_700);
      // Saving the draft again keeps its own name and price too.
      const { clientId: _c, ...rest } = body(pkg.active);
      const saved = Invoice.parse(
        expectOk(await t.firm('put', `/${invoice.id}`, t.people.ownerA, rest)).body,
      );
      expect(saved.lines[0]?.package).toEqual({ id: pkg.active, name: NAME() });
      expect(saved.totalCents).toBe(10_200);
    } finally {
      await t.inScope(t.ids.firmA, (tx) =>
        tx.servicePackage.update({
          where: { businessId_id: { businessId: t.ids.firmA, id: pkg.active } },
          data: { name: NAME(), packagePriceCents: 7_700 },
        }),
      );
    }
  });

  it('is 404 for a draft, an archived, another firm’s or an unknown package, and saves nothing', async () => {
    const before = await count();
    for (const id of [pkg.draft, pkg.archived, pkg.other, '0199c3b0-0000-7000-8000-00000000ffff']) {
      const res = await t.firm('post', '', t.people.ownerA, body(id));
      expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    }
    const bad = await t.firm('post', '', t.people.ownerA, body('not-an-id'));
    expect(bad.status).toBe(400);
    expect(await count()).toBe(before);
    // The same on an update: the draft keeps its lines.
    const invoice = await create(pkg.active);
    const { clientId: _c, ...rest } = body(pkg.draft);
    const res = await t.firm('put', `/${invoice.id}`, t.people.ownerA, rest);
    expect([res.status, codeOf(res)]).toEqual([404, 'NOT_FOUND']);
    expect((await storedLines(invoice.id))[0]?.packageId).toBe(pkg.active);
  });

  it('lets a draft keep a package the firm archived since, and drop it', async () => {
    const id = await t.inScope(t.ids.firmA, async (tx) => {
      const row = await tx.servicePackage.create({
        data: {
          businessId: t.ids.firmA,
          name: `Fake Seasonal Package ${t.run}`,
          shortDescription: 'A fake package',
          status: 'ACTIVE',
          packagePriceCents: 5_000,
        },
        select: { id: true },
      });
      return row.id;
    });
    const invoice = await create(id);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.servicePackage.update({
        where: { businessId_id: { businessId: t.ids.firmA, id } },
        data: { status: 'INACTIVE', archivedAt: new Date() },
      }),
    );
    const { clientId: _c, ...kept } = body(id);
    const saved = Invoice.parse(
      expectOk(await t.firm('put', `/${invoice.id}`, t.people.ownerA, kept)).body,
    );
    expect(saved.lines[0]?.package).toEqual({ id, name: `Fake Seasonal Package ${t.run}` });
    // A new invoice can no longer take it.
    expect((await t.firm('post', '', t.people.ownerA, body(id))).status).toBe(404);
    const { clientId: _d, ...dropped } = body(null);
    const custom = Invoice.parse(
      expectOk(await t.firm('put', `/${invoice.id}`, t.people.ownerA, dropped)).body,
    );
    expect(custom.lines.map((l) => l.package)).toEqual([null, null]);
  });

  it('prints the line as written for the client, without the package reference', async () => {
    const invoice = await create(pkg.active, { clientId: t.ids.one });
    expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
    const res = expectOk(await t.portal('get', `/${invoice.id}`, t.people.primary));
    const mine = MyInvoiceDetail.parse(res.body);
    expect(mine.lines[0]?.description).toBe(`${NAME()} — A fake package`);
    expect(mine.lines[0]?.unitAmountCents).toBe(7_700);
    expect(JSON.stringify(res.body)).not.toContain(pkg.active);
  });

  it('bills the same package on every invoice of a recurring schedule', async () => {
    const invoice = await create(pkg.active, {
      paymentTerms: 'net_14',
      recurring: { frequency: 'MONTHLY', maxOccurrences: 3 },
    });
    const scheduleId = invoice.recurring!.id;
    const lines = await t.inScope(t.ids.firmA, (tx) =>
      tx.recurringInvoiceLine.findMany({
        where: { recurringInvoiceId: scheduleId },
        orderBy: { sortOrder: 'asc' },
        select: { packageId: true, itemName: true },
      }),
    );
    expect(lines).toEqual([
      { packageId: pkg.active, itemName: NAME() },
      { packageId: null, itemName: null },
    ]);
    const detail = expectOk(await t.firm('get', `/recurring/${scheduleId}`, t.people.ownerA))
      .body as { lines: { package?: { id: string; name: string } | null }[] };
    expect(detail.lines.map((l) => l.package)).toEqual([{ id: pkg.active, name: NAME() }, null]);
    // The next period's invoice carries it too.
    expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
    expectOk(await t.firm('post', `/recurring/${scheduleId}/send-now`, t.people.ownerA, {}));
    const made = await t.inScope(t.ids.firmA, (tx) =>
      tx.invoice.findMany({
        where: { recurringInvoiceId: scheduleId, id: { not: invoice.id } },
        select: { lines: { orderBy: { sortOrder: 'asc' }, select: { packageId: true } } },
      }),
    );
    expect(made).toHaveLength(1);
    expect(made[0]?.lines.map((l) => l.packageId)).toEqual([pkg.active, null]);
  });

  it('Staff cannot create one, and another firm cannot use the package', async () => {
    const staff = await t.firm(
      'post',
      '',
      t.people.staffA,
      body(pkg.active, { clientId: t.ids.one }),
    );
    expect(staff.status).toBe(403);
    const other = await t.firm(
      'post',
      '',
      t.people.ownerB,
      { ...body(pkg.active), clientId: t.ids.clientB },
      t.ids.firmB,
    );
    expect([other.status, codeOf(other)]).toEqual([404, 'NOT_FOUND']);
  });
});
