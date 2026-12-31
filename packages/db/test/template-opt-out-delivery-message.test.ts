// Templates Review 3 R3-R05 and M17 (migration fir75_opt_out_and_delivery_message): the
// announcement choice made at sign-up waits on the portal account, and a report schedule keeps the
// firm's own email message. Runs as the app role under RLS. Synthetic.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import { connect, createTwoFirms, type TwoFirms } from './r38-helpers.js';
import { r39Fixtures } from './r39-fixtures.js';

const urls = inject('dbUrls');

describe('the announcement choice at sign-up', () => {
  const { owner, db } = connect(urls);
  let f: TwoFirms;
  beforeAll(async () => {
    f = await createTwoFirms(owner, 'fir75');
  });

  async function signUp(data: { announcementOptOut?: boolean } = {}): Promise<string> {
    const userId = randomUUID();
    const email = `${userId}@signups.test`;
    await runInScope(owner, { kind: 'platform' }, (tx) =>
      tx.user.create({
        data: { id: userId, cognitoSub: userId, pool: 'CLIENT', email, name: 'Fake' },
      }),
    );
    const row = await db
      .forBusiness(f.firmA)
      .clientAccount.create({ data: { businessId: f.firmA, userId, email, ...data } });
    return row.id;
  }
  const choice = async (id: string) =>
    (await db.forBusiness(f.firmA).clientAccount.findUniqueOrThrow({ where: { id } }))
      .announcementOptOut;

  it('is off unless the person chose it, and is kept', async () => {
    expect(await choice(await signUp())).toBe(false);
    expect(await choice(await signUp({ announcementOptOut: true }))).toBe(true);
  });

  it('is hidden from another firm, which cannot change it', async () => {
    const id = await signUp({ announcementOptOut: true });
    const other = db.forBusiness(f.firmB);
    await expect(other.clientAccount.findUnique({ where: { id } })).resolves.toBeNull();
    const changed = await other.clientAccount.updateMany({
      where: { id },
      data: { announcementOptOut: false },
    });
    expect(changed.count).toBe(0);
    expect(await choice(id)).toBe(true);
  });
});

describe('a report schedule’s delivery message', () => {
  const { A, B, as, setup, close } = r39Fixtures(urls);
  let report = '';
  beforeAll(async () => {
    await setup();
    report = (
      await as(A).reportDefinition.create({
        data: {
          businessId: A.id,
          category: 'FINANCIAL',
          dataSource: 'invoices_payments',
          name: 'Revenue',
          columns: ['client_name', 'amount'],
          datePreset: 'this_year',
          ownerUserId: A.owner,
        },
      })
    ).id;
  });
  afterAll(close);

  const schedule = (data: { deliveryMessage?: string | null } = {}) =>
    as(A).reportSchedule.create({
      data: {
        businessId: A.id,
        definitionId: report,
        name: 'Every two weeks',
        frequency: 'CUSTOM',
        intervalCount: 2,
        intervalUnit: 'WEEK',
        startsOn: new Date('2026-12-28'),
        runTime: new Date('1970-01-01T08:00:00Z'),
        timezone: 'America/New_York',
        datePreset: 'previous_week',
        formats: ['CSV'],
        ownerUserId: A.owner,
        ...data,
      },
    });

  it('is empty by default, holds up to 2,000 characters and can be cleared', async () => {
    expect((await schedule()).deliveryMessage).toBeNull();
    const row = await schedule({ deliveryMessage: 'x'.repeat(2000) });
    expect(row.deliveryMessage).toHaveLength(2000);
    const cleared = await as(A).reportSchedule.update({
      where: { id: row.id },
      data: { deliveryMessage: null },
    });
    expect(cleared.deliveryMessage).toBeNull();
  });

  it('refuses a blank or longer message', async () => {
    for (const deliveryMessage of ['', '   ', 'x'.repeat(2001)])
      await expect(schedule({ deliveryMessage })).rejects.toThrow(
        /report_schedules_delivery_message/,
      );
  });

  it('is hidden from another firm, which cannot change it', async () => {
    const { id } = await schedule({ deliveryMessage: 'Hello (fake)' });
    await expect(as(B).reportSchedule.findUnique({ where: { id } })).resolves.toBeNull();
    const changed = await as(B).reportSchedule.updateMany({
      where: { id },
      data: { deliveryMessage: 'Changed' },
    });
    expect(changed.count).toBe(0);
  });
});
