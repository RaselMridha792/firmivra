// Client Portal Review 3 R04 (migration r04_signup_business_and_override, the owner's approval
// Dec 16): a Business sign-up keeps its name, address and EIN answer, and a possible match can be
// overridden with who, when, why and what was checked. Runs as the app role under RLS. Synthetic.
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);

/** A synthetic portal login with a sign-up in firm A. */
async function signUp(): Promise<string> {
  const userId = randomUUID();
  const email = `${userId}@signups.test`;
  await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.user.create({
      data: { id: userId, cognitoSub: userId, pool: 'CLIENT', email, name: 'Fake' },
    }),
  );
  const row = await A().clientAccount.create({ data: { businessId: f.firmA, userId, email } });
  return row.id;
}

const BUSINESS = {
  accountType: 'BUSINESS',
  businessName: 'Example Bakery LLC (fake)',
  businessAddressLine1: '100 Example Street',
  businessAddressLine2: 'Suite 2',
  businessCity: 'Las Vegas',
  businessState: 'NV',
  businessPostalCode: '89101',
  businessEinStatus: 'TO_BE_APPLIED_FOR',
} as const;

beforeAll(async () => {
  f = await createTwoFirms(owner, 'r04su');
});

describe('a business sign-up', () => {
  it('starts with no business details and no classification review', async () => {
    const id = await signUp();
    await expect(A().clientAccount.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({
      businessName: null,
      businessAddressLine1: null,
      businessAddressLine2: null,
      businessCity: null,
      businessState: null,
      businessPostalCode: null,
      businessEinStatus: null,
      classificationReview: false,
    });
  });

  it('keeps the name, the address, the EIN answer and the review flag', async () => {
    const id = await signUp();
    const data = { ...BUSINESS, classificationReview: true };
    await A().clientAccount.update({ where: { id }, data });
    await expect(A().clientAccount.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject(
      data,
    );
  });

  it('refuses blank, too long, hidden or badly shaped values', async () => {
    const id = await signUp();
    for (const data of [
      { businessName: '  ' },
      { businessName: 'x'.repeat(201) },
      { businessName: 'Example\u202eLLC' },
      { businessAddressLine1: '' },
      { businessAddressLine1: 'x'.repeat(201) },
      { businessAddressLine2: ' ' },
      { businessCity: 'x'.repeat(101) },
      { businessState: 'Nevada' },
      { businessState: 'nv' },
      { businessPostalCode: '8' },
    ]) {
      expect(
        await failure(A().clientAccount.update({ where: { id }, data })),
        JSON.stringify(data).slice(0, 60),
      ).toMatch(/check constraint/i);
    }
  });

  it('stays inside its firm', async () => {
    const id = await signUp();
    await A().clientAccount.update({ where: { id }, data: BUSINESS });
    await expect(B().clientAccount.findUnique({ where: { id } })).resolves.toBeNull();
    await expect(
      B().clientAccount.updateMany({ where: { id }, data: { businessName: 'Other (fake)' } }),
    ).resolves.toEqual({ count: 0 });
  });
});

describe('an overridden match', () => {
  const candidate = async () =>
    A().clientSignupMatchCandidate.create({
      data: {
        businessId: f.firmA,
        clientAccountId: await signUp(),
        candidateClientId: f.clientA,
        matchedOn: ['phone'],
      },
    });
  const update = (id: string, data: Record<string, unknown>) =>
    A().clientSignupMatchCandidate.update({ where: { id }, data });
  const full = () => ({
    resolution: 'OVERRIDDEN',
    reviewedByUserId: f.memberA,
    reviewedAt: new Date(),
    rationale: 'Two people share this phone',
    evidence: 'Called the number on the record; the client confirmed',
  });

  it('keeps who, when, why, what was checked and the result', async () => {
    const row = await candidate();
    expect(row.evidence).toBeNull();
    const data = full();
    await expect(update(row.id, data)).resolves.toMatchObject(data);
  });

  it('needs every part of it', async () => {
    const { id } = await candidate();
    for (const missing of [
      { reviewedByUserId: null },
      { reviewedAt: null },
      { rationale: null },
      { rationale: ' ' },
      { evidence: null },
      { evidence: ' ' },
      { evidence: 'x'.repeat(501) },
    ]) {
      expect(
        await failure(update(id, { ...full(), ...missing })),
        JSON.stringify(missing).slice(0, 60),
      ).toMatch(/check constraint/i);
    }
    expect(await failure(update(id, { ...full(), reviewedByUserId: f.memberB }))).toMatch(
      /foreign key/i,
    );
  });

  it('leaves Not a match as it was: no evidence needed', async () => {
    const { id } = await candidate();
    await expect(
      update(id, {
        resolution: 'NOT_A_MATCH',
        reviewedByUserId: f.memberA,
        reviewedAt: new Date(),
      }),
    ).resolves.toMatchObject({ resolution: 'NOT_A_MATCH', evidence: null });
  });

  it('has its own operation, which names the sign-up', async () => {
    const operation = (clientAccountId: string | null) =>
      A().clientSignupOperation.create({
        data: {
          businessId: f.firmA,
          clientAccountId,
          kind: 'OVERRIDE_MATCH',
          idempotencyKey: randomUUID(),
          requestHash: createHash('sha256').update(randomUUID()).digest('hex'),
          status: 'COMMITTED',
          correlationId: randomUUID(),
          actorUserId: f.memberA,
        },
      });
    await expect(operation(await signUp())).resolves.toMatchObject({ kind: 'OVERRIDE_MATCH' });
    expect(await failure(operation(null))).toMatch(/check constraint/i);
  });
});
