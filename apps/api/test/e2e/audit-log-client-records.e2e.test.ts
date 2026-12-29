// End-to-end: Audit Log Review 3 (firmivra-team #82), on synthetic data only. AL-R04: the Client
// filter also finds what happened to a client's payments, recurring invoices, document request
// packets and repeating tasks, whose rows name no client; and a portal sign-up not linked to a
// client yet is named by the person, never by their email address, in the list and the export.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditLogPage } from '@firmivra/types';
import { nyDay, startInvoiceApp } from './invoice-setup.js';

let t: Awaited<ReturnType<typeof startInvoiceApp>>;
const signUpId = randomUUID();
/** The rows each client's records wrote, by record id. */
const written = { one: [] as string[], two: [] as string[] };

const log = async (path: string) =>
  request(t.app.getHttpServer())
    .get(`/api/v1/business/audit-log${path}`)
    .set('x-business-id', t.ids.firmA)
    .set('authorization', `Bearer ${await t.tokenFor(t.people.ownerA.email)}`);
const read = async (path: string) => {
  const res = await log(path);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AuditLogPage.parse(res.body);
};

beforeAll(async () => {
  t = await startInvoiceApp('alclient');
  const A = { businessId: t.ids.firmA };
  for (const [key, clientId, engagementId] of [
    ['one', t.ids.one, t.ids.engagementOne],
    ['two', t.ids.two, t.ids.engagementTwo],
  ] as const) {
    const invoice = await t.draft(clientId, { status: 'OPEN' });
    await t.inScope(t.ids.firmA, async (tx) => {
      const startOn = new Date(`${nyDay(5)}T00:00:00.000Z`);
      const payment = await tx.payment.create({
        data: {
          ...A,
          invoiceId: invoice.id,
          currency: 'usd',
          accountId: `acct_${t.run}A`,
          amountCents: 5_000,
          methodType: 'card',
          processorRef: `cs_test_${randomUUID().replace(/-/g, '')}`,
        },
      });
      const schedule = await tx.recurringInvoice.create({
        data: {
          ...A,
          clientId,
          name: 'Fake monthly',
          frequency: 'MONTHLY',
          startOn,
          nextSendOn: startOn,
        },
      });
      const packet = await tx.documentRequestPacket.create({
        data: {
          ...A,
          clientId,
          engagementId,
          title: 'Fake packet',
          requestedByUserId: t.people.ownerA.id,
        },
      });
      const series = await tx.taskSeries.create({
        data: { ...A, clientId, title: 'Fake repeating task', unit: 'MONTH', startOn },
      });
      const rows = [
        ['payment', payment.id],
        ['recurring_invoice', schedule.id],
        ['document_request_packet', packet.id],
        ['task_series', series.id],
      ] as const;
      // As the modules write them: the record's id, and no client in the details.
      await tx.auditLog.createMany({
        data: rows.map(([entityType, entityId]) => ({
          ...A,
          action: 'alowned.changed',
          entityType,
          entityId,
          actorUserId: null,
        })),
      });
      written[key].push(...rows.map(([, id]) => id));
    });
  }
  // A person who signed up in the portal and is not linked to a client yet.
  await t.inScope(t.ids.firmA, async (tx) => {
    await tx.clientAccount.update({
      where: { userId: t.people.spouse.id },
      data: { id: signUpId, clientId: null, status: 'PENDING_APPROVAL' },
    });
    await tx.auditLog.create({
      data: {
        ...A,
        action: 'alsignup.requested',
        entityType: 'client_account',
        entityId: signUpId,
        actorUserId: null,
      },
    });
  });
});
afterAll(async () => {
  await t?.app.close();
});

describe('AL-R04: the records of a client whose rows name no client', () => {
  it('finds each client’s own payments, schedules, packets and repeating tasks, never another’s', async () => {
    for (const [key, id] of [
      ['one', t.ids.one],
      ['two', t.ids.two],
    ] as const) {
      const page = await read(`?clientId=${id}&action=alowned.`);
      expect(page.items.map((e) => e.entity.id).sort()).toEqual([...written[key]].sort());
      expect(page.total).toBe(4);
      const csv = await log(`/export?clientId=${id}&action=alowned.`);
      expect(csv.status).toBe(200);
      for (const record of written[key]) expect(csv.text).toContain(record);
    }
  });
});

describe('AL-R04: no contact details in rows or the export', () => {
  it('a sign-up not linked to a client is named by the person, not by email', async () => {
    const page = await read('?action=alsignup.');
    expect(page.items[0]?.entity).toMatchObject({ name: 'Fake alclient spouse', deleted: false });
    const csv = await log('/export?action=alsignup.');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Fake alclient spouse');
    for (const text of [JSON.stringify(page), csv.text]) {
      expect(text).not.toContain(t.people.spouse.email);
    }
  });
});
