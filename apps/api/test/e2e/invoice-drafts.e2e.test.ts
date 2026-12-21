// End-to-end: R7 step 7, the firm's invoice drafts (contract in packages/types/src/payments). Owner
// and Admin create drafts and replace them whole; the database computes every amount; numbers are
// INV-{year}-{4 digits} per firm. Staff get 403 on every change. Firm B never reaches firm A's
// drafts. Changes are audited.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MyInvoiceDetail } from '@firmivra/types';
import { codeOf, expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;

beforeAll(async () => {
  t = await startInvoiceApp('r7d');
});

afterAll(async () => {
  await t.app.close();
});

/** A draft made through the API by Owner A. */
const create = async (clientId: string, extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId,
        lines: [{ description: 'Tax return', unitAmountCents: 50_000 }],
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );

describe('create and update a draft', () => {
  it('numbers drafts per firm and keeps the amounts the database computes', async () => {
    const res = await t.firm('post', '', t.people.adminA, {
      clientId: t.ids.one,
      engagementId: t.ids.engagementOne,
      lines: [
        { description: 'Return', quantity: 1.5, unitAmountCents: 3_333 },
        { description: 'Schedule C', unitAmountCents: 10_000 },
      ],
      discountCents: 1_000,
      dueOn: nyDay(30),
    });
    const first = Invoice.parse(expectOk(res).body);
    const year = nyDay().slice(0, 4);
    expect(first.number).toMatch(new RegExp(`^INV-${year}-\\d{4}$`));
    expect(first).toMatchObject({
      status: 'DRAFT',
      clientStatus: null,
      client: { id: t.ids.one },
      service: { id: t.ids.engagementOne, title: '2025 Tax Return' },
      title: '2025 Tax Return',
      subtotalCents: 15_000, // 1.5 x 33.33 = 49.995, rounded half up to 50.00
      discountCents: 1_000,
      totalCents: 14_000,
      balanceDueCents: 14_000,
      amountPaidCents: 0,
      payments: [],
      createdBy: { userId: t.people.adminA.id },
    });
    expect(first.lines.map((l) => [l.description, l.quantity, l.amountCents])).toEqual([
      ['Return', 1.5, 5_000],
      ['Schedule C', 1, 10_000],
    ]);

    // Six at once still get the next numbers, one each (no 500 on a second collision).
    const many = await Promise.all(Array.from({ length: 6 }, () => create(t.ids.two)));
    const n = (num: string) => Number(num.slice(-4));
    expect(many.map((i) => n(i.number)).sort((x, y) => x - y)).toEqual(
      [1, 2, 3, 4, 5, 6].map((k) => n(first.number) + k),
    );
    expect(many[0]!.title).toBe('Tax return'); // no service: the first line

    const audit = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findFirst({ where: { action: 'invoice.created', entityId: first.id } }),
    );
    expect(audit).toMatchObject({ actorUserId: t.people.adminA.id, entityType: 'invoice' });
    expect(audit?.metadata).toEqual({
      clientId: t.ids.one,
      number: first.number,
      totalCents: 14_000,
      lines: 2,
    });
  });

  it('shows a trimmed discount reason to the client, preserves it for older callers, and clears it at zero', async () => {
    const reason = 'Fake early-payment courtesy';
    const draft = await create(t.ids.one, {
      discountCents: 1_000,
      discountReason: `  ${reason}  `,
    });
    expect(draft).toMatchObject({ discountCents: 1_000, discountReason: reason });

    const legacyUpdate = Invoice.parse(
      expectOk(
        await t.firm('put', `/${draft.id}`, t.people.ownerA, {
          lines: [{ description: 'Tax return', unitAmountCents: 50_000 }],
          discountCents: 2_000,
          dueOn: nyDay(30),
        }),
      ).body,
    );
    expect(legacyUpdate.discountReason).toBe(reason);

    const changedReason = 'Fake loyalty credit';
    const changed = Invoice.parse(
      expectOk(
        await t.firm('put', `/${draft.id}`, t.people.ownerA, {
          lines: [{ description: 'Tax return', unitAmountCents: 50_000 }],
          discountCents: 2_000,
          discountReason: changedReason,
          dueOn: nyDay(30),
        }),
      ).body,
    );
    expect(changed.discountReason).toBe(changedReason);
    const updates = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { action: 'invoice.updated', entityId: draft.id },
        select: { metadata: true },
      }),
    );
    const metadata = updates.map((item) => JSON.stringify(item.metadata));
    expect(metadata.some((item) => item.includes('discountReasonChanged'))).toBe(true);
    expect(metadata.every((item) => !item.includes(changedReason))).toBe(true);

    const cleared = Invoice.parse(
      expectOk(
        await t.firm('put', `/${draft.id}`, t.people.ownerA, {
          lines: [{ description: 'Tax return', unitAmountCents: 50_000 }],
          discountCents: 0,
          discountReason: changedReason,
          dueOn: nyDay(30),
        }),
      ).body,
    );
    expect(cleared).toMatchObject({ discountCents: 0, discountReason: null });

    const tooLong = await t.firm('post', '', t.people.ownerA, {
      clientId: t.ids.one,
      lines: [{ description: 'Tax return', unitAmountCents: 50_000 }],
      dueOn: nyDay(30),
      discountCents: 1_000,
      discountReason: 'x'.repeat(201),
    });
    expect([tooLong.status, codeOf(tooLong)]).toEqual([400, 'VALIDATION_FAILED']);

    const visible = await create(t.ids.one, {
      discountCents: 1_000,
      discountReason: reason,
    });
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoice.update({
        where: { businessId_id: { businessId: t.ids.firmA, id: visible.id } },
        data: { status: 'OPEN', issuedAt: new Date() },
      }),
    );
    expect(
      MyInvoiceDetail.parse(
        expectOk(await t.portal('get', `/${visible.id}`, t.people.primary)).body,
      ).discountReason,
    ).toBe(reason);
  });

  it('PUT replaces the whole draft, lines included', async () => {
    const created = await create(t.ids.one, { engagementId: t.ids.engagementOne });
    const res = await t.firm('put', `/${created.id}`, t.people.ownerA, {
      lines: [{ description: 'Bookkeeping', quantity: 2, unitAmountCents: 7_550 }],
      dueOn: nyDay(20),
      scheduledFor: nyDay(10),
    });
    const updated = Invoice.parse(expectOk(res).body);
    expect(updated).toMatchObject({
      id: created.id,
      number: created.number,
      service: null,
      title: 'Bookkeeping',
      subtotalCents: 15_100,
      discountCents: 0,
      totalCents: 15_100,
      scheduledFor: nyDay(10),
      dueOn: nyDay(20),
    });
    expect(updated.lines).toHaveLength(1);
    const audited = await t.inScope(t.ids.firmA, (tx) =>
      tx.auditLog.count({ where: { action: 'invoice.updated', entityId: created.id } }),
    );
    expect(audited).toBe(1);
  });

  it('refuses amounts in the request, a discount above the subtotal and a bad schedule (400)', async () => {
    const base = {
      clientId: t.ids.one,
      lines: [{ description: 'x', unitAmountCents: 100 }],
      dueOn: nyDay(5),
    };
    for (const body of [
      { ...base, totalCents: 100 },
      { ...base, businessId: t.ids.firmB },
      { ...base, lines: [{ description: 'x', unitAmountCents: 100, amountCents: 1 }] },
      { ...base, discountCents: 101 },
      { ...base, lines: [] },
      { ...base, lines: [{ description: 'x', quantity: 1.234, unitAmountCents: 100 }] },
      { ...base, scheduledFor: nyDay(6) },
    ]) {
      const res = await t.firm('post', '', t.people.ownerA, body);
      expect([res.status, codeOf(res)], JSON.stringify(body)).toEqual([400, 'VALIDATION_FAILED']);
    }
  });

  it("404 for another firm's client or another client's service; 409 for an archived client or a sent invoice", async () => {
    const body = { lines: [{ description: 'x', unitAmountCents: 100 }], dueOn: nyDay(5) };
    const cases: [object, number, string][] = [
      [{ ...body, clientId: t.ids.clientB }, 404, 'NOT_FOUND'],
      [{ ...body, clientId: randomUUID() }, 404, 'NOT_FOUND'],
      [{ ...body, clientId: t.ids.one, engagementId: t.ids.engagementTwo }, 404, 'NOT_FOUND'],
      [{ ...body, clientId: t.ids.old }, 409, 'CLIENT_ARCHIVED'],
    ];
    for (const [b, status, code] of cases) {
      const res = await t.firm('post', '', t.people.ownerA, b);
      expect([res.status, codeOf(res)], JSON.stringify(b)).toEqual([status, code]);
    }

    const sent = await create(t.ids.two);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.invoice.update({ where: { id: sent.id }, data: { status: 'OPEN', issuedAt: new Date() } }),
    );
    // I-N06: a sent invoice with nothing paid is edited too, but only with a reason
    // (invoice-edit.e2e.test.ts has the rest).
    const put = await t.firm('put', `/${sent.id}`, t.people.ownerA, body);
    expect([put.status, codeOf(put)]).toEqual([400, 'VALIDATION_FAILED']);
    // 404 comes before 409: a service of another client on a sent invoice.
    const wrong = await t.firm('put', `/${sent.id}`, t.people.ownerA, {
      ...body,
      engagementId: t.ids.engagementOne,
    });
    expect([wrong.status, codeOf(wrong)]).toEqual([404, 'NOT_FOUND']);
  });

  it('refuses a PUT on a draft whose client was archived since (409), changing nothing', async () => {
    const clientId = await t.inScope(
      t.ids.firmA,
      async (tx) =>
        (
          await tx.client.create({
            data: { businessId: t.ids.firmA, displayName: `Later archived ${randomUUID()}` },
          })
        ).id,
    );
    const draft = await create(clientId);
    await t.inScope(t.ids.firmA, (tx) =>
      tx.client.update({ where: { id: clientId }, data: { archivedAt: new Date() } }),
    );
    const body = { lines: [{ description: 'Changed', unitAmountCents: 999 }], dueOn: nyDay(5) };
    const res = await t.firm('put', `/${draft.id}`, t.people.ownerA, body);
    expect([res.status, codeOf(res)]).toEqual([409, 'CLIENT_ARCHIVED']);
    const after = Invoice.parse(
      expectOk(await t.firm('get', `/${draft.id}`, t.people.ownerA)).body,
    );
    expect([after.updatedAt, after.subtotalCents]).toEqual([draft.updatedAt, draft.subtotalCents]);
  });
});

describe('who may change a draft', () => {
  it('refuses Staff with 403 before the body or the id is read', async () => {
    const theirs = await create(t.ids.one);
    for (const res of [
      await t.firm('post', '', t.people.staffA, { clientId: t.ids.one }),
      await t.firm('put', `/${theirs.id}`, t.people.staffA, {}),
      await t.firm('put', '/not-a-uuid', t.people.staffA, {}),
    ]) {
      expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([403, 'FORBIDDEN']);
    }
  });

  it("gives firm B's owner 404 for firm A's drafts and clients, and changes nothing", async () => {
    const a = await create(t.ids.one);
    const body = { lines: [{ description: 'x', unitAmountCents: 100 }], dueOn: nyDay(5) };
    for (const res of [
      await t.firm('put', `/${a.id}`, t.people.ownerB, body, t.ids.firmB),
      await t.firm('post', '', t.people.ownerB, { ...body, clientId: t.ids.one }, t.ids.firmB),
    ]) {
      expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([404, 'NOT_FOUND']);
    }
    const unchanged = Invoice.parse(
      expectOk(await t.firm('get', `/${a.id}`, t.people.ownerA)).body,
    );
    expect(unchanged.updatedAt).toBe(a.updatedAt);
  });
});
