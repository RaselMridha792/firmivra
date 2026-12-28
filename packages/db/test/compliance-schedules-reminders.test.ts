// Compliance Review 3: client schedules by service (D01), reminders inherited from the firm default
// (D04) and the record of reminders sent. Isolation between firms, the shape rules, and the
// migration's backfill. Runs as the app role under RLS.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
let serviceA: string;
let serviceB: string;
let deadlineA: string;
let deadlineB: string;
let accountA: string;
let accountB: string;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);

const newService = async (businessId: string) =>
  (
    await db.forBusiness(businessId).service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: `Bookkeeping ${randomUUID()}` },
    })
  ).id;
const newDeadline = async (businessId: string, clientId: string, inherited?: boolean) =>
  (
    await db.forBusiness(businessId).complianceDeadline.create({
      data: {
        businessId,
        clientId,
        name: 'Sales tax return (fake)',
        type: 'SALES_TAX',
        dueOn: new Date('2027-04-20'),
        ...(inherited === undefined ? {} : { remindersInherited: inherited }),
      },
    })
  ).id;
/** A synthetic portal login of the client. */
const newAccount = (businessId: string, clientId: string) =>
  runInScope(owner, { kind: 'platform' }, async (tx) => {
    const id = randomUUID();
    const email = `${id}@crs.test`;
    await tx.user.create({
      data: { id, cognitoSub: id, pool: 'CLIENT', email, name: 'Fake Client' },
    });
    return { id, email };
  }).then(({ id, email }) =>
    runInScope(owner, { kind: 'business', businessId }, async (tx) => {
      const account = await tx.clientAccount.create({
        data: { businessId, clientId, userId: id, email, status: 'ACTIVE' },
      });
      return account.id;
    }),
  );

const schedule = (data: Record<string, unknown> = {}) =>
  A().clientServiceSchedule.create({
    data: {
      businessId: f.firmA,
      clientId: f.clientA,
      serviceId: serviceA,
      cadence: 'MONTHLY',
      dayOfPeriod: 10,
      source: 'STAFF',
      updatedByUserId: f.memberA,
      ...data,
    },
  });
const send = (data: Record<string, unknown> = {}) =>
  A().complianceReminderSend.create({
    data: {
      businessId: f.firmA,
      deadlineId: deadlineA,
      kind: 'MANUAL',
      recipientUserId: f.member2A,
      channel: 'IN_APP',
      status: 'SENT',
      sentByUserId: f.memberA,
      ...data,
    },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 'crs');
  serviceA = await newService(f.firmA);
  serviceB = await newService(f.firmB);
  deadlineA = await newDeadline(f.firmA, f.clientA);
  deadlineB = await newDeadline(f.firmB, f.clientB);
  accountA = await newAccount(f.firmA, f.clientA);
  accountB = await newAccount(f.firmB, f.clientB);
});

describe('client_service_schedules', () => {
  it('keeps one row per client, service and source', async () => {
    const staff = await schedule();
    await expect(
      schedule({ source: 'PORTAL', cadence: 'QUARTERLY', dayOfPeriod: 31 }),
    ).resolves.toMatchObject({ source: 'PORTAL', dayOfPeriod: 31 });
    expect(await failure(schedule())).toMatch(/unique/i);
    await expect(
      A().clientServiceSchedule.update({ where: { id: staff.id }, data: { dayOfPeriod: 5 } }),
    ).resolves.toMatchObject({ dayOfPeriod: 5 });
    await A().clientServiceSchedule.delete({ where: { id: staff.id } });
    expect(await A().clientServiceSchedule.count({ where: { clientId: f.clientA } })).toBe(1);
  });

  it('refuses a day outside 1 to 31, and a submission on a schedule not from an intake', async () => {
    const serviceId = await newService(f.firmA);
    for (const dayOfPeriod of [0, 32]) {
      expect(await failure(schedule({ serviceId, dayOfPeriod }))).toMatch(/check constraint/i);
    }
    expect(await failure(schedule({ serviceId, intakeSubmissionId: randomUUID() }))).toMatch(
      /check constraint/i,
    );
    // An intake schedule names a submission of the firm.
    expect(
      await failure(schedule({ serviceId, source: 'INTAKE', intakeSubmissionId: randomUUID() })),
    ).toMatch(/foreign key/i);
  });

  it("is the firm's own: another firm neither reads, changes nor writes it", async () => {
    const serviceId = await newService(f.firmA);
    const row = await schedule({ serviceId });
    expect(await B().clientServiceSchedule.findMany()).toEqual([]);
    const { count } = await B().clientServiceSchedule.updateMany({
      where: { id: row.id },
      data: { dayOfPeriod: 1 },
    });
    expect(count).toBe(0);
    expect((await B().clientServiceSchedule.deleteMany({ where: { id: row.id } })).count).toBe(0);
    expect(
      await failure(
        B().clientServiceSchedule.create({
          data: {
            businessId: f.firmA,
            clientId: f.clientA,
            serviceId,
            cadence: 'ANNUAL',
            dayOfPeriod: 1,
            source: 'PORTAL',
          },
        }),
      ),
    ).toMatch(/row-level security|violates/i);
  });

  it("never points at another firm's client or service", async () => {
    expect(await failure(schedule({ clientId: f.clientB, source: 'INTAKE' }))).toMatch(
      /foreign key/i,
    );
    expect(await failure(schedule({ serviceId: serviceB, source: 'INTAKE' }))).toMatch(
      /foreign key/i,
    );
  });
});

describe('firm_service_schedule_defaults', () => {
  const key = () => ({ businessId_serviceId: { businessId: f.firmA, serviceId: serviceA } });

  it('has one row per service, day 1 to 31', async () => {
    const data = {
      businessId: f.firmA,
      serviceId: serviceA,
      cadence: 'QUARTERLY' as const,
      dayOfPeriod: 15,
      updatedByUserId: f.memberA,
    };
    await A().firmServiceScheduleDefault.create({ data });
    expect(await failure(A().firmServiceScheduleDefault.create({ data }))).toMatch(/unique/i);
    expect(
      await failure(
        A().firmServiceScheduleDefault.update({ where: key(), data: { dayOfPeriod: 40 } }),
      ),
    ).toMatch(/check constraint/i);
  });

  it("is the firm's own, and never names another firm's service", async () => {
    expect(await B().firmServiceScheduleDefault.findMany()).toEqual([]);
    expect(
      (
        await B().firmServiceScheduleDefault.updateMany({
          where: { serviceId: serviceA },
          data: { dayOfPeriod: 1 },
        })
      ).count,
    ).toBe(0);
    const data = { cadence: 'MONTHLY' as const, dayOfPeriod: 1 };
    expect(
      await failure(
        B().firmServiceScheduleDefault.create({
          data: { ...data, businessId: f.firmA, serviceId: serviceA },
        }),
      ),
    ).toMatch(/row-level security|violates|unique/i);
    expect(
      await failure(
        A().firmServiceScheduleDefault.create({
          data: { ...data, businessId: f.firmA, serviceId: serviceB },
        }),
      ),
    ).toMatch(/foreign key/i);
    await expect(
      A().firmServiceScheduleDefault.findUniqueOrThrow({ where: key() }),
    ).resolves.toMatchObject({ dayOfPeriod: 15 });
  });
});

describe('compliance_reminder_sends', () => {
  it('is insert-only for the app role', async () => {
    const row = await send();
    expect(
      await failure(
        A().complianceReminderSend.update({
          where: { id: row.id },
          data: { status: 'FAILED', errorCode: 'X' },
        }),
      ),
    ).toMatch(/permission denied/i);
    expect(await failure(A().complianceReminderSend.delete({ where: { id: row.id } }))).toMatch(
      /permission denied/i,
    );
  });

  it('has exactly one recipient, an error code only when it failed, and a sender when manual', async () => {
    for (const data of [
      { recipientUserId: null },
      { recipientClientAccountId: accountA },
      { status: 'FAILED' },
      { errorCode: 'EMAIL_FAILED' },
      { status: 'FAILED', errorCode: 'the address was refused' },
      { sentByUserId: null },
      { kind: 'SCHEDULED' },
      { kind: 'SCHEDULED', sentByUserId: null },
    ]) {
      expect(await failure(send(data)), JSON.stringify(data)).toMatch(/check constraint/i);
    }
    await expect(
      send({
        recipientUserId: null,
        recipientClientAccountId: accountA,
        channel: 'EMAIL',
        status: 'FAILED',
        errorCode: 'EMAIL_FAILED',
      }),
    ).resolves.toMatchObject({ status: 'FAILED' });
  });

  it('sends a scheduled reminder once per due date and channel; a failed try does not stop a retry', async () => {
    const reminder = await A().complianceDeadlineReminder.create({
      data: { businessId: f.firmA, deadlineId: deadlineA, daysBefore: 7, channels: ['EMAIL'] },
    });
    const scheduled = (data: Record<string, unknown> = {}) =>
      send({
        kind: 'SCHEDULED',
        sentByUserId: null,
        reminderId: reminder.id,
        firedFor: new Date('2027-04-20'),
        channel: 'EMAIL',
        ...data,
      });
    const failed = { status: 'FAILED', errorCode: 'EMAIL_FAILED' };
    await scheduled(failed);
    await scheduled(failed);
    await scheduled();
    expect(await failure(scheduled())).toMatch(/unique/i);
    await expect(scheduled({ channel: 'IN_APP' })).resolves.toBeTruthy();
    await expect(scheduled({ firedFor: new Date('2027-05-20') })).resolves.toBeTruthy();

    // Replacing the deadline's reminders keeps the record and clears only the link.
    await A().complianceDeadlineReminder.delete({ where: { id: reminder.id } });
    const kept = await A().complianceReminderSend.findMany({
      where: { deadlineId: deadlineA, kind: 'SCHEDULED' },
    });
    expect(kept).toHaveLength(5);
    expect(kept.every((r) => r.reminderId === null && r.businessId === f.firmA)).toBe(true);
  });

  it("is the firm's own, and never names another firm's deadline or people", async () => {
    expect(await B().complianceReminderSend.findMany()).toEqual([]);
    for (const data of [
      { deadlineId: deadlineB },
      { recipientUserId: f.memberB },
      { recipientUserId: null, recipientClientAccountId: accountB },
      { sentByUserId: f.memberB },
    ]) {
      expect(await failure(send(data)), JSON.stringify(data)).toMatch(/foreign key/i);
    }
    expect(
      await failure(
        B().complianceReminderSend.create({
          data: {
            businessId: f.firmA,
            deadlineId: deadlineA,
            kind: 'MANUAL',
            recipientUserId: f.member2A,
            channel: 'IN_APP',
            status: 'SENT',
            sentByUserId: f.memberA,
          },
        }),
      ),
    ).toMatch(/row-level security|violates/i);
  });
});

describe('compliance_deadlines.reminders_inherited (D04)', () => {
  const inherited = async (businessId: string, id: string) =>
    (
      await db.forBusiness(businessId).complianceDeadline.findUniqueOrThrow({
        where: { id },
        select: { remindersInherited: true },
      })
    ).remindersInherited;

  it('is on for a new deadline, and another firm cannot change it', async () => {
    const id = await newDeadline(f.firmA, f.clientA);
    expect(await inherited(f.firmA, id)).toBe(true);
    const { count } = await B().complianceDeadline.updateMany({
      where: { id },
      data: { remindersInherited: false },
    });
    expect(count).toBe(0);
    expect(await inherited(f.firmA, id)).toBe(true);
  });

  it("the migration's backfill turns it off where the deadline has reminders, in every firm", async () => {
    const withOwn = await newDeadline(f.firmA, f.clientA);
    const without = await newDeadline(f.firmA, f.clientA);
    const inB = await newDeadline(f.firmB, f.clientB);
    await A().complianceDeadlineReminder.create({
      data: { businessId: f.firmA, deadlineId: withOwn, daysBefore: 3 },
    });
    await B().complianceDeadlineReminder.create({
      data: { businessId: f.firmB, deadlineId: inB, daysBefore: 5 },
    });

    const sql = readFileSync(
      new URL(
        '../prisma/migrations/20261227130000_compliance_schedules_reminders/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const start = sql.indexOf('DO $$', sql.indexOf('-- ---------- Backfill'));
    const backfill = sql.slice(start, sql.indexOf('$$;', start) + 3);
    expect(backfill).toMatch(/FOREACH firm IN ARRAY firms LOOP[\s\S]*UPDATE compliance_deadlines/);
    await owner.$executeRawUnsafe(backfill);

    expect(await inherited(f.firmA, withOwn)).toBe(false);
    expect(await inherited(f.firmA, without)).toBe(true);
    expect(await inherited(f.firmB, inB)).toBe(false);
  });
});
