// End-to-end: Settings > Payments' Invoice Defaults, Reminders & Automations and Taxes & Fees
// (R55; Octavia's Invoices & Payments review of Oct 27, IP-F13). Every option is off until the
// firm saves; a stale save is 409; Owner and Admin only; one firm never reads another's; each
// change is audited by field or record name. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { InvoiceTaxRateList, PaymentPreferences } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
let app: INestApplication;
const run = randomUUID().slice(0, 6);

beforeAll(async () => {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
});

afterAll(async () => {
  await app.close();
});

const tokens = new Map<string, string>();
async function call(
  method: 'get' | 'patch' | 'post' | 'put',
  path: string,
  who: { email: string },
  body?: object,
) {
  let token = tokens.get(who.email);
  if (!token) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/dev/token')
      .send({ email: who.email });
    token = (res.body as { token: string }).token;
    tokens.set(who.email, token);
  }
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/settings/payment-preferences${path}`)
    .set('authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
}
const code = (res: request.Response) => (res.body as { error?: { code: string } }).error?.code;
const prefs = (res: request.Response) => PaymentPreferences.parse(res.body);

describe('payment preferences (IP-F13)', () => {
  let current: PaymentPreferences;

  it('starts with every option off, for any firm that never saved', async () => {
    current = prefs(await call('get', '', fx.users.ownerB));
    expect(current).toEqual({
      invoiceDefaults: {
        invoicePrefix: 'INV-',
        defaultTerms: 'net_14',
        defaultMemo: null,
        customTermDays: [],
      },
      reminders: {
        sendReminders: false,
        reminderDaysBeforeList: [3],
        notifyOverdue: false,
        overdueReminderDays: 7,
        overdueReminderMax: 3,
        autoReceipts: true,
        autoApplyPayments: false,
        retryAttempts: 0,
        retryIntervalDays: 3,
      },
      taxesAndFees: {
        lateFeeEnabled: false,
        lateFeeType: null,
        lateFeePercent: null,
        lateFeeCents: null,
        tippingEnabled: false,
        requirePaymentBeforeDue: false,
      },
      updatedAt: null,
    });
  });

  it('saves the three sections, audited by field, and refuses a stale save', async () => {
    const start = prefs(await call('get', '', fx.users.ownerA));
    const body = {
      ...start,
      invoiceDefaults: {
        invoicePrefix: 'LVP-',
        defaultTerms: 'net_30',
        defaultMemo: 'Thank you (fake)',
        customTermDays: [],
      },
      reminders: { ...start.reminders, autoReceipts: false, sendReminders: true },
      taxesAndFees: {
        ...start.taxesAndFees,
        lateFeeEnabled: true,
        lateFeeType: 'PERCENT',
        lateFeePercent: 1.5,
      },
    };
    const saved = prefs(await call('patch', '', fx.users.ownerA, body));
    expect(saved.invoiceDefaults.invoicePrefix).toBe('LVP-');
    expect(saved.taxesAndFees).toMatchObject({
      lateFeeType: 'PERCENT',
      lateFeePercent: 1.5,
      lateFeeCents: null,
    });
    expect(saved.updatedAt).not.toBeNull();
    // The same read again is stale now.
    expect(code(await call('patch', '', fx.users.ownerA, body))).toBe('SAVE_CONFLICT');
    // Another firm still has its defaults.
    expect(prefs(await call('get', '', fx.users.ownerB)).updatedAt).toBeNull();

    const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    const [log] = await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: fx.firmA.id, action: 'payment_preferences.updated' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      }),
    );
    await db.$disconnect();
    expect((log?.metadata as { fields: string[] }).fields.sort()).toEqual(
      [
        'autoReceipts',
        'defaultMemo',
        'defaultTerms',
        'invoicePrefix',
        'lateFeeEnabled',
        'lateFeePercent',
        'lateFeeType',
        'sendReminders',
      ].sort(),
    );

    // Reset to Default (after the screen's confirmation): every option off again, but receipts (R10).
    const reset = prefs(
      await call('post', '/reset', fx.users.ownerA, { updatedAt: saved.updatedAt }),
    );
    expect(reset.reminders).toMatchObject({ autoReceipts: true, sendReminders: false });
    expect(reset.invoiceDefaults.invoicePrefix).toBe('INV-');
  });

  it('keeps a stored late fee, which the screen does not show, through a save and a reset', async () => {
    const lateFee = {
      lateFeeEnabled: true,
      lateFeeType: 'FIXED' as const,
      lateFeePercent: null,
      lateFeeCents: 2500,
    };
    const start = prefs(await call('get', '', fx.users.ownerA));
    const stored = prefs(
      await call('patch', '', fx.users.ownerA, {
        ...start,
        taxesAndFees: { ...start.taxesAndFees, ...lateFee },
      }),
    );
    // As the screen saves: everything it read, with only the field it changed.
    const saved = prefs(
      await call('patch', '', fx.users.ownerA, {
        ...stored,
        taxesAndFees: { ...stored.taxesAndFees, tippingEnabled: true },
      }),
    );
    expect(saved.taxesAndFees).toMatchObject({ ...lateFee, tippingEnabled: true });
    const reset = prefs(
      await call('post', '/reset', fx.users.ownerA, { updatedAt: saved.updatedAt }),
    );
    expect(reset.taxesAndFees).toMatchObject({ ...lateFee, tippingEnabled: false });
    // The firm's settings as the next tests expect them.
    const off = {
      lateFeeEnabled: false,
      lateFeeType: null,
      lateFeePercent: null,
      lateFeeCents: null,
    };
    const last = prefs(
      await call('patch', '', fx.users.ownerA, {
        ...reset,
        taxesAndFees: { ...reset.taxesAndFees, ...off },
      }),
    );
    expect(last.taxesAndFees).toMatchObject(off);
  });

  it('I-N04: reminds on several days before the due date and stops overdue notices at a cap', async () => {
    const start = prefs(await call('get', '', fx.users.ownerA));
    const send = (reminders: object, updatedAt = start.updatedAt) =>
      call('patch', '', fx.users.ownerA, {
        ...start,
        reminders: { ...start.reminders, ...reminders },
        updatedAt,
      });
    for (const bad of [
      { reminderDaysBeforeList: [] },
      { reminderDaysBeforeList: [7, 7] },
      { reminderDaysBeforeList: [1, 2, 3, 4, 5, 6] },
      { reminderDaysBeforeList: [61] },
      { overdueReminderMax: 0 },
      { overdueReminderMax: 13 },
      { reminderDaysBefore: 3 },
    ]) {
      expect(code(await send(bad)), JSON.stringify(bad)).toBe('VALIDATION_FAILED');
    }
    const saved = prefs(
      await send({ reminderDaysBeforeList: [1, 7, 0], overdueReminderMax: 4, sendReminders: true }),
    );
    expect(saved.reminders).toMatchObject({
      reminderDaysBeforeList: [7, 1, 0],
      overdueReminderMax: 4,
    });
    // The older single column keeps the earliest day.
    const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    const row = await runInScope(db, { kind: 'business', businessId: fx.firmA.id }, (tx) =>
      tx.paymentSettings.findUniqueOrThrow({
        where: { businessId: fx.firmA.id },
        select: { reminderDaysBefore: true },
      }),
    );
    await db.$disconnect();
    expect(row.reminderDaysBefore).toBe(7);
  });

  it('I-D01: a save ignores payment before the due date (withdrawn); an older screen still saves', async () => {
    const start = prefs(await call('get', '', fx.users.ownerA));
    expect(start.taxesAndFees.requirePaymentBeforeDue).toBe(false);
    const saved = prefs(
      await call('patch', '', fx.users.ownerA, {
        ...start,
        taxesAndFees: {
          ...start.taxesAndFees,
          tippingEnabled: true,
          requirePaymentBeforeDue: true,
        },
      }),
    );
    expect(saved.taxesAndFees).toMatchObject({
      tippingEnabled: true,
      requirePaymentBeforeDue: false,
    });
    const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    const [log] = await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: fx.firmA.id, action: 'payment_preferences.updated' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      }),
    );
    await db.$disconnect();
    expect((log?.metadata as { fields: string[] }).fields).toEqual(['tippingEnabled']);
    await call('post', '/reset', fx.users.ownerA, { updatedAt: saved.updatedAt });
  });

  it("keeps the firm's own terms beside the standard ones, offered as the default", async () => {
    const start = prefs(await call('get', '', fx.users.ownerA));
    const withTerms = (customTermDays: number[], defaultTerms = 'net_14') => ({
      ...start,
      invoiceDefaults: { ...start.invoiceDefaults, customTermDays, defaultTerms },
    });
    for (const bad of [
      withTerms([30]),
      withTerms([45, 45]),
      withTerms([0]),
      withTerms([366]),
      withTerms([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 15]),
      withTerms([45], 'net_90'),
    ]) {
      expect(code(await call('patch', '', fx.users.ownerA, bad))).toBe('VALIDATION_FAILED');
    }
    const saved = prefs(await call('patch', '', fx.users.ownerA, withTerms([60, 45], 'net_45')));
    expect(saved.invoiceDefaults).toMatchObject({
      customTermDays: [45, 60],
      defaultTerms: 'net_45',
    });
    expect(prefs(await call('get', '', fx.users.ownerA)).invoiceDefaults.customTermDays).toEqual([
      45, 60,
    ]);
    // Another firm's list stays its own (empty).
    expect(prefs(await call('get', '', fx.users.ownerB)).invoiceDefaults.customTermDays).toEqual(
      [],
    );
    const reset = prefs(
      await call('post', '/reset', fx.users.ownerA, { updatedAt: saved.updatedAt }),
    );
    expect(reset.invoiceDefaults).toMatchObject({ customTermDays: [], defaultTerms: 'net_14' });
  });

  it('checks the input and lets only Owner and Admin in', async () => {
    const start = prefs(await call('get', '', fx.users.ownerA));
    for (const bad of [
      { ...start, invoiceDefaults: { ...start.invoiceDefaults, invoicePrefix: 'TOO LONG PREFIX' } },
      { ...start, invoiceDefaults: { ...start.invoiceDefaults, defaultTerms: 'net_99' } },
      { ...start, taxesAndFees: { ...start.taxesAndFees, lateFeeEnabled: true } },
      { ...start, reminders: { ...start.reminders, retryAttempts: 11 } },
      { ...start, businessId: fx.firmB.id },
    ]) {
      expect(code(await call('patch', '', fx.users.ownerA, bad))).toBe('VALIDATION_FAILED');
    }
    expect((await call('get', '', fx.users.staffA)).status).toBe(403);
    expect((await call('patch', '', fx.users.staffA, start)).status).toBe(403);
  });

  it('keeps one default tax, refuses a repeated name, archives, and keeps firms apart', async () => {
    const a = (
      await call('post', '/tax-rates', fx.users.ownerA, {
        name: `State ${run}`,
        rateBps: 600,
        isDefault: true,
      })
    ).body as { id: string };
    const b = (
      await call('post', '/tax-rates', fx.users.ownerA, {
        name: `County ${run}`,
        rateBps: 125,
        isDefault: true,
      })
    ).body as { id: string };
    const list = InvoiceTaxRateList.parse(
      (await call('get', '/tax-rates', fx.users.ownerA)).body,
    ).items;
    expect(list.filter((t) => t.isDefault).map((t) => t.id)).toEqual([b.id]);
    expect(
      code(await call('post', '/tax-rates', fx.users.ownerA, { name: `State ${run}`, rateBps: 1 })),
    ).toBe('NAME_TAKEN');
    expect(
      code(await call('post', '/tax-rates', fx.users.ownerA, { name: 'X', rateBps: 10_001 })),
    ).toBe('VALIDATION_FAILED');
    // Firm B reaches none of firm A's rates.
    expect(
      (await call('put', `/tax-rates/${a.id}`, fx.users.ownerB, { name: 'Taken', rateBps: 1 }))
        .status,
    ).toBe(404);
    expect(
      InvoiceTaxRateList.parse((await call('get', '/tax-rates', fx.users.ownerB)).body).items.map(
        (t) => t.id,
      ),
    ).not.toContain(a.id);
    const after = InvoiceTaxRateList.parse(
      (await call('post', `/tax-rates/${b.id}/archive`, fx.users.ownerA)).body,
    ).items;
    expect(after.map((t) => t.id)).not.toContain(b.id);
    // A removed rate's name is free again (#89): a mistyped one is replaced under its own name.
    const again = await call('post', '/tax-rates', fx.users.ownerA, {
      name: `County ${run}`,
      rateBps: 150,
    });
    expect([again.status, (again.body as { rateBps: number }).rateBps]).toEqual([201, 150]);
  });

  it('manages invoice templates the same way', async () => {
    const t = (
      await call('post', '/templates', fx.users.ownerA, {
        name: `Standard ${run}`,
        memo: 'Fake memo',
        isDefault: true,
      })
    ).body as { id: string; isDefault: boolean; showLogo: boolean };
    expect(t).toMatchObject({ isDefault: true, showLogo: true });
    expect(
      code(await call('post', '/templates', fx.users.ownerA, { name: `Standard ${run}` })),
    ).toBe('NAME_TAKEN');
    expect((await call('post', `/templates/${t.id}/archive`, fx.users.ownerB)).status).toBe(404);
    expect((await call('post', `/templates/${t.id}/archive`, fx.users.ownerA)).status).toBe(200);
  });
});
