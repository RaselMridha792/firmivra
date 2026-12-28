// End-to-end: Invoices Review 3 R16, Invoice Defaults on new invoices. The invoice number prefix
// saved in Settings > Payments starts every new invoice number (`{prefix}{year}-{4 digits}`):
// numbers already issued keep theirs, a new prefix counts from 0001, numbers made at once stay
// unique and each firm counts on its own. The Default memo is a new invoice's Notes to Client
// (printed on it) unless the invoice says otherwise, and the client sees it. Synthetic data only.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MyInvoiceDetail, PaymentPreferences } from '@firmivra/types';
import { expectOk, Invoice, nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
beforeAll(async () => {
  t = await startInvoiceApp('r16p');
});
afterAll(async () => {
  await t.app.close();
});

const prefs = async (
  method: 'get' | 'patch',
  body?: object,
  who = t.people.ownerA,
  businessId = t.ids.firmA,
) => {
  const req = request(t.app.getHttpServer())
    [method]('/api/v1/business/settings/payment-preferences')
    .set('x-business-id', businessId)
    .set('authorization', `Bearer ${await t.tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
};
/** Saves Invoice Defaults through Settings > Payments, as the Owner does. */
const saveDefaults = async (patch: Partial<PaymentPreferences['invoiceDefaults']>) => {
  const { updatedAt, ...sections } = PaymentPreferences.parse(expectOk(await prefs('get')).body);
  expectOk(
    await prefs('patch', {
      ...sections,
      invoiceDefaults: { ...sections.invoiceDefaults, ...patch },
      updatedAt,
    }),
  );
};
const create = async (extra: object = {}) =>
  Invoice.parse(
    expectOk(
      await t.firm('post', '', t.people.ownerA, {
        clientId: t.ids.one,
        lines: [{ description: 'Fake R16 prefix service', unitAmountCents: 10_000 }],
        dueOn: nyDay(30),
        ...extra,
      }),
    ).body,
  );
const year = () => nyDay(0).slice(0, 4);
const seq = (number: string) => Number(/-(\d{4,})$/.exec(number)?.[1]);

describe('R16: the invoice number prefix', () => {
  it('numbers new invoices with the saved prefix; issued numbers keep theirs', async () => {
    // Never saved: the default prefix.
    const before = await create();
    expect(before.number).toMatch(new RegExp(`^INV-${year()}-\\d{4}$`));

    await saveDefaults({ invoicePrefix: 'LVP-' });
    const first = await create();
    expect(first.number).toBe(`LVP-${year()}-0001`);
    const second = await create();
    expect(second.number).toBe(`LVP-${year()}-0002`);
    // The invoice made before the change keeps its number.
    const kept = Invoice.parse(
      expectOk(await t.firm('get', `/${before.id}`, t.people.ownerA)).body,
    );
    expect(kept.number).toBe(before.number);

    // Back to the old prefix: it goes on from its own last number, never reusing one.
    await saveDefaults({ invoicePrefix: 'INV-' });
    const back = await create();
    expect(back.number).toBe(`INV-${year()}-${String(seq(before.number) + 1).padStart(4, '0')}`);
  });

  it('gives invoices made at once different, consecutive numbers with the prefix', async () => {
    await saveDefaults({ invoicePrefix: 'Q7' });
    const made = await Promise.all(Array.from({ length: 5 }, () => create()));
    const numbers = made.map((i) => i.number).sort();
    expect(numbers).toEqual([1, 2, 3, 4, 5].map((n) => `Q7${year()}-000${n}`));
  });

  it("an empty prefix gives the year and number only; another firm's prefix is its own", async () => {
    await saveDefaults({ invoicePrefix: '' });
    expect((await create()).number).toBe(`${year()}-0001`);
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
    expect(b.number).toBe(`INV-${year()}-0001`);
    await saveDefaults({ invoicePrefix: 'INV-' });
  });
});

describe('R16: the Default memo', () => {
  it("starts a new invoice's Notes to Client, which the client sees", async () => {
    await saveDefaults({ defaultMemo: 'Thank you for choosing us (fake memo).' });
    const draft = await create();
    expect(draft.notesToClient).toBe('Thank you for choosing us (fake memo).');
    expectOk(await t.firm('post', `/${draft.id}/send`, t.people.ownerA, {}));
    const mine = MyInvoiceDetail.parse(
      expectOk(await t.portal('get', `/${draft.id}`, t.people.primary)).body,
    );
    expect(mine.notesToClient).toBe('Thank you for choosing us (fake memo).');
  });

  it('gives way to a note typed on the invoice, or none chosen', async () => {
    expect((await create({ notesToClient: 'Typed on this invoice (fake).' })).notesToClient).toBe(
      'Typed on this invoice (fake).',
    );
    expect((await create({ notesToClient: null })).notesToClient).toBeNull();
  });

  it("gives way to the chosen template's own memo; a template without one keeps it", async () => {
    const template = (name: string, memo: string | null) =>
      t.inScope(t.ids.firmA, (tx) =>
        tx.invoiceTemplate.create({
          data: { businessId: t.ids.firmA, name: `${name} ${t.run}`, memo },
          select: { id: true },
        }),
      );
    const own = await create({
      templateId: (await template('Fake own memo', 'Template memo (fake).')).id,
    });
    expect([own.memo, own.notesToClient]).toEqual(['Template memo (fake).', null]);
    const blank = await create({ templateId: (await template('Fake no memo', null)).id });
    expect([blank.memo, blank.notesToClient]).toEqual([
      null,
      'Thank you for choosing us (fake memo).',
    ]);
  });

  it('leaves invoices already made as they were when the memo changes or goes', async () => {
    const made = await create();
    await saveDefaults({ defaultMemo: null });
    expect(
      Invoice.parse(expectOk(await t.firm('get', `/${made.id}`, t.people.ownerA)).body)
        .notesToClient,
    ).toBe('Thank you for choosing us (fake memo).');
    expect((await create()).notesToClient).toBeNull();
  });
});
