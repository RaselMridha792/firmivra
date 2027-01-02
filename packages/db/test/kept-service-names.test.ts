// FIR-100 (migration fir100_kept_names_type_templates_resources): an appointment and a submitted
// intake version keep their service's name as it was, so renaming the service does not rename them.
// Null on every row made before. Runs as the app role under RLS. Synthetic.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { r39Fixtures, type Firm } from './r39-fixtures.js';

const { A, B, as, ownerIn, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
const LONGEST = 'x'.repeat(200);
const REFUSED = ['', '   ', 'x'.repeat(201)];
let form = '';

let day = 0;
/** An appointment on its own day, so none overlap. */
const book = (data: { serviceName?: string | null } = {}, f: Firm = A) => {
  const startsAt = new Date(Date.UTC(2034, 0, 1 + day++, 15));
  return as(f).appointment.create({
    data: {
      businessId: f.id,
      staffUserId: f.owner,
      clientId: f.client,
      serviceId: f.service,
      locationKind: 'PHONE',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 1_800_000),
      ...data,
    },
  });
};
const intake = () =>
  as(A)
    .intake.create({ data: { businessId: A.id, formId: form, engagementId: A.eng } })
    .then((i) => i.id);
const draft = (intakeId: string, version = 1, serviceName?: string) =>
  as(A).intakeSubmission.create({
    data: { businessId: A.id, intakeId, version, ...(serviceName ? { serviceName } : {}) },
  });
const change = (id: string, data: { serviceName?: string | null; submittedAt?: Date }) =>
  as(A).intakeSubmission.update({ where: { id }, data });
const rename = (name: string) => as(A).service.update({ where: { id: A.service }, data: { name } });

beforeAll(async () => {
  await setup();
  await ownerIn(A, async (tx) => {
    const data = {
      businessId: A.id,
      serviceId: A.service,
      version: 1,
      title: 'Intake',
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
    };
    form = (await tx.intakeForm.create({ data })).id;
    // Submits here carry no signature: the signature rules have their own tests.
    await tx.intakeSettings.create({ data: { businessId: A.id, requireSignature: false } });
  });
});
afterAll(close);

describe('an appointment', () => {
  it('keeps the name it was booked with when the service is renamed', async () => {
    const before = await book();
    const row = await book({ serviceName: 'Annual tax' });
    await rename('Individual tax return');
    const read = (id: string) =>
      as(A).appointment.findUniqueOrThrow({ where: { id }, include: { service: true } });
    expect(await read(row.id)).toMatchObject({
      serviceName: 'Annual tax',
      service: { name: 'Individual tax return' },
    });
    // One booked without it stays null: its screens show the service's name as it is now.
    expect((await read(before.id)).serviceName).toBeNull();
  });

  it('takes 1 to 200 characters, not only blanks', async () => {
    expect((await book({ serviceName: LONGEST })).serviceName).toBe(LONGEST);
    for (const serviceName of REFUSED) {
      expect(await outcome(book({ serviceName }))).toMatch(/appointments_service_name/);
    }
  });
});

describe('a submitted intake version', () => {
  it('takes the name with the submit, and is locked with it', async () => {
    const d = await draft(await intake());
    expect(d.serviceName).toBeNull();
    const sent = await change(d.id, { submittedAt: new Date(), serviceName: 'Annual tax' });
    expect(sent.submittedAt).not.toBeNull();
    await rename('Business tax return');
    for (const serviceName of ['Business tax return', null]) {
      expect(await outcome(change(d.id, { serviceName }))).toMatch(/submitted version is locked/);
    }
    const kept = await as(A).intakeSubmission.findUniqueOrThrow({ where: { id: d.id } });
    expect(kept.serviceName).toBe('Annual tax');
    // The next version has its own.
    const next = await draft(d.intakeId, 2);
    await change(next.id, { submittedAt: new Date(), serviceName: 'Business tax return' });
    const names = await as(A).intakeSubmission.findMany({
      where: { intakeId: d.intakeId },
      orderBy: { version: 'asc' },
      select: { serviceName: true },
    });
    expect(names.map((v) => v.serviceName)).toEqual(['Annual tax', 'Business tax return']);
  });

  it('is submitted without a name as before, which then stays null', async () => {
    const d = await draft(await intake());
    expect((await change(d.id, { submittedAt: new Date() })).serviceName).toBeNull();
    expect(await outcome(change(d.id, { serviceName: 'Later' }))).toMatch(
      /submitted version is locked/,
    );
  });

  it('takes 1 to 200 characters, not only blanks', async () => {
    const d = await draft(await intake(), 1, LONGEST);
    expect(d.serviceName).toBe(LONGEST);
    for (const serviceName of REFUSED) {
      expect(await outcome(change(d.id, { serviceName }))).toMatch(
        /intake_submissions_service_name/,
      );
    }
  });
});

describe('isolation', () => {
  it("firm B neither sees nor changes firm A's kept names", async () => {
    const a = await book({ serviceName: 'Annual tax' });
    const s = await draft(await intake(), 1, 'Annual tax');
    const b = as(B);
    expect(await b.appointment.findMany({ where: { serviceName: { not: null } } })).toEqual([]);
    expect(await b.intakeSubmission.findMany()).toEqual([]);
    const data = { serviceName: 'Changed' };
    expect((await b.appointment.updateMany({ data })).count).toBe(0);
    expect((await b.intakeSubmission.updateMany({ data })).count).toBe(0);
    const [appointment, submission] = [
      await as(A).appointment.findUniqueOrThrow({ where: { id: a.id } }),
      await as(A).intakeSubmission.findUniqueOrThrow({ where: { id: s.id } }),
    ];
    expect([appointment.serviceName, submission.serviceName]).toEqual(['Annual tax', 'Annual tax']);
  });
});
