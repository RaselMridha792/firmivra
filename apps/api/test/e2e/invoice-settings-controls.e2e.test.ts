// End-to-end: Invoices Review 3 R16, the remaining settings and form controls on a real invoice.
// Invoice numbers stay unique per firm when several are made at once, and each firm counts on its
// own; Notes to Client, the Internal Note and Assigned Staff are kept through an edit, and the
// internal note never reaches the client; a custom line (no service) keeps its own text, quantity
// and rate; Deposit To takes only the firm's own live accounts. (Invoice Defaults save and reset,
// templates, attachments and duplicates have their own files: payment-preferences, invoice-extras,
// invoice-receipts and invoices.) Synthetic data only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MyInvoiceDetail } from '@firmivra/types';
import { expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r16');
});
afterAll(async () => {
  await t.app.close();
});

const NUMBER = /^INV-\d{4}-(\d{4,})$/;
const create = async (extra: object = {}, who = t.people.ownerA, businessId?: string) =>
  Invoice.parse(
    expectOk(
      await t.firm(
        'post',
        '',
        who,
        {
          clientId: t.ids.one,
          lines: [{ description: 'Fake R16 service', unitAmountCents: 10_000 }],
          dueOn: nyDay(30),
          ...extra,
        },
        businessId,
      ),
    ).body,
  );

describe('R16: unique invoice numbers', () => {
  it('gives invoices made at once different, consecutive numbers', async () => {
    const made = await Promise.all(Array.from({ length: 6 }, () => create()));
    const numbers = made.map((i) => i.number);
    expect(new Set(numbers).size).toBe(6);
    const seq = numbers.map((n) => Number(NUMBER.exec(n)?.[1])).sort((a, b) => a - b);
    expect(seq.every((n, i) => i === 0 || n === seq[0]! + i)).toBe(true);
  });

  it("counts each firm on its own: firm B's numbers never skip for firm A's", async () => {
    const a = await create();
    const b = Invoice.parse(
      expectOk(
        await t.firm(
          'post',
          '',
          t.people.ownerB,
          {
            clientId: t.ids.clientB,
            lines: [{ description: 'Fake R16 B service', unitAmountCents: 5_000 }],
            dueOn: nyDay(30),
          },
          t.ids.firmB,
        ),
      ).body,
    );
    expect(b.number).toMatch(NUMBER);
    const next = await create();
    expect(Number(NUMBER.exec(next.number)?.[1])).toBe(Number(NUMBER.exec(a.number)?.[1]) + 1);
  });
});

describe('R16: notes, assigned staff and custom lines', () => {
  it('keeps the notes and Assigned Staff through an edit; the internal note stays in the firm', async () => {
    const draft = await create({
      notesToClient: 'Thanks for your business (fake).',
      internalNote: 'R16-INTERNAL first note (fake)',
      assignedUserId: t.people.staffA.id,
    });
    expect([draft.notesToClient, draft.internalNote, draft.assignedTo?.userId]).toEqual([
      'Thanks for your business (fake).',
      'R16-INTERNAL first note (fake)',
      t.people.staffA.id,
    ]);
    const edited = Invoice.parse(
      expectOk(
        await t.firm('put', `/${draft.id}`, t.people.ownerA, {
          lines: [{ description: 'Fake R16 service', unitAmountCents: 10_000 }],
          dueOn: nyDay(30),
          notesToClient: 'Payment is due in 30 days (fake).',
          internalNote: 'R16-INTERNAL second note (fake)',
          assignedUserId: t.people.adminA.id,
        }),
      ).body,
    );
    const read = Invoice.parse(expectOk(await t.firm('get', `/${draft.id}`, t.people.ownerA)).body);
    for (const i of [edited, read]) {
      expect([i.notesToClient, i.internalNote, i.assignedTo?.userId]).toEqual([
        'Payment is due in 30 days (fake).',
        'R16-INTERNAL second note (fake)',
        t.people.adminA.id,
      ]);
    }
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
    const portal = await t.portal('get', `/${draft.id}`, t.people.primary);
    const mine = MyInvoiceDetail.parse(expectOk(portal).body);
    expect(mine.notesToClient).toBe('Payment is due in 30 days (fake).');
    expect(JSON.stringify(portal.body)).not.toContain('R16-INTERNAL');
  });

  it('keeps a custom line as written: its text, a part quantity and its rate', async () => {
    const draft = await create({
      lines: [
        {
          description: 'Custom: extra consultation hour (fake)',
          quantity: 2.5,
          unitAmountCents: 12_000,
        },
        { description: 'Custom: courier fee (fake)', unitAmountCents: 1_999, taxable: false },
      ],
    });
    expect(
      draft.lines.map((l) => [l.description, l.quantity, l.unitAmountCents, l.amountCents]),
    ).toEqual([
      ['Custom: extra consultation hour (fake)', 2.5, 12_000, 30_000],
      ['Custom: courier fee (fake)', 1, 1_999, 1_999],
    ]);
    expect(draft.lines.every((l) => (l.package ?? null) === null)).toBe(true);
    expect(draft.totalCents).toBe(31_999);
  });
});

describe('R16: Deposit To', () => {
  it("takes only one of the firm's own live accounts", async () => {
    const [mine, theirs] = await Promise.all([
      t.inScope(t.ids.firmA, (tx) =>
        tx.depositAccount.create({
          data: { businessId: t.ids.firmA, name: `R16 Operating ${t.run} (fake)` },
        }),
      ),
      t.inScope(t.ids.firmB, (tx) =>
        tx.depositAccount.create({
          data: { businessId: t.ids.firmB, name: `R16 B Operating ${t.run} (fake)` },
        }),
      ),
    ]);
    const invoice = await create();
    expectOk(await t.firm('post', `/${invoice.id}/send`, t.people.ownerA, {}));
    const record = (depositAccountId: string) =>
      t.firm('post', `/${invoice.id}/offline-payments`, t.people.ownerA, {
        method: 'CASH',
        amountCents: 1_000,
        receivedOn: nyDay(0),
        idempotencyKey: randomUUID(),
        depositAccountId,
      });
    expect((await record(theirs.id)).status).toBe(404);
    const paid = Invoice.parse(expectOk(await record(mine.id)).body);
    expect(paid.offlinePayments.map((p) => p.depositAccount?.id)).toEqual([mine.id]);
  });
});
