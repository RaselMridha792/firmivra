// R55 (Intake 1, r55_db_batch section 8): a submit needs no signature when the firm's Require
// Signature switch is off and none was given. With the switch on (or no settings row), or with a
// signature given, the check is as in r0_intake_agreements. Runs as the app role under RLS.
// Appointments Review 4 (R10, appointments_r10_service_agreement_off): a service with its client
// agreement off (services.agreement_off) needs no signature either, whatever the firm's switch says.
// A lead's unsigned submit for such a service keeps the lead's acceptance of the firm's current
// Terms and Privacy (intake_legal_acceptances, insert-only) when the firm has published both.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, createPrismaClient, runInScope, type TxClient } from '../src/client.js';
import { TEST_CLIENT_OPTIONS } from '../src/testing.js';

const urls = inject('dbUrls');
const owner = createPrismaClient(urls.owner, TEST_CLIENT_OPTIONS);
const db = createDatabase(urls.app, TEST_CLIENT_OPTIONS);

const run = randomUUID().slice(0, 8);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const NEEDS = /needs the signature/;
const ACKS = [{ key: 'read', label: 'I read it', text: 'Synthetic.', required: true }];

type Firm = { id: string; formId: string; versionId: string; bodySha256: string };
const firms: { sw: Firm; none: Firm; off: Firm } = {} as never;

/** A firm with a service, a published form and a firm-wide agreement; made as the owner role. */
async function makeFirm(tag: string): Promise<Firm> {
  const id = (
    await runInScope(owner, { kind: 'platform' }, (tx) =>
      tx.business.create({ data: { slug: `iss-${tag}-${run}`, name: tag } }),
    )
  ).id;
  const user = randomUUID();
  await runInScope(owner, { kind: 'platform' }, (tx) =>
    tx.user.create({
      data: { id: user, cognitoSub: user, pool: 'STAFF', email: `${user}@iss.test`, name: 'Fake' },
    }),
  );
  return runInScope(owner, { kind: 'business', businessId: id }, async (tx) => {
    const businessId = id;
    await tx.membership.create({
      data: { businessId, userId: user, role: 'OWNER', status: 'ACTIVE' },
    });
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
    });
    const form = await tx.intakeForm.create({
      data: {
        businessId,
        serviceId: service.id,
        version: 1,
        title: 'Intake',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    const agreement = await tx.firmAgreement.create({
      data: { businessId, scope: 'ALL_INTAKES', createdByUserId: user },
    });
    const version = await tx.firmAgreementVersion.create({
      data: {
        businessId,
        agreementId: agreement.id,
        version: 1,
        title: 'Firm-wide',
        bodyMarkdown: 'Synthetic firm-wide text. Not legal text.',
        acknowledgments: ACKS,
        publishedByUserId: user,
      },
    });
    return { id, formId: form.id, versionId: version.id, bodySha256: version.bodySha256 };
  });
}

const inFirm = <T>(firm: Firm, fn: (tx: TxClient) => Promise<T>) =>
  db.withScope({ kind: 'business', businessId: firm.id }, fn);

/** A lead with its intake and a draft submission. */
async function newDraft(firm: Firm) {
  const businessId = firm.id;
  const form = await db.forBusiness(businessId).intakeForm.findUniqueOrThrow({
    where: { id: firm.formId },
  });
  const lead = await db.forBusiness(businessId).lead.create({
    data: {
      businessId,
      serviceId: form.serviceId,
      firstName: 'Lena',
      lastName: 'Lead',
      email: `lead-${randomUUID()}@iss.test`,
    },
  });
  const intake = await db
    .forBusiness(businessId)
    .intake.create({ data: { businessId, formId: firm.formId, leadId: lead.id } });
  const submission = await db.forBusiness(businessId).intakeSubmission.create({
    data: { businessId, intakeId: intake.id, version: 1, answers: { fullName: 'Lena Lead' } },
  });
  return { lead, intake, submission };
}

/** Turns the client agreement of the firm's one service off or on (as the app role). */
const setServiceOff = async (firm: Firm, agreementOff: boolean) => {
  const form = await db.forBusiness(firm.id).intakeForm.findUniqueOrThrow({
    where: { id: firm.formId },
  });
  return db.forBusiness(firm.id).service.update({
    where: { id: form.serviceId },
    data: { agreementOff },
  });
};

const setSwitch = (firm: Firm, requireSignature: boolean) =>
  db.forBusiness(firm.id).intakeSettings.upsert({
    where: { businessId: firm.id },
    create: { businessId: firm.id, requireSignature },
    update: { requireSignature },
  });

/** Signs (firm-wide agreement ticked) in the transaction `tx`. */
const signIn = (firm: Firm, tx: TxClient, d: Awaited<ReturnType<typeof newDraft>>) =>
  tx.intakeSignature.create({
    data: {
      businessId: firm.id,
      submissionId: d.submission.id,
      intakeId: d.intake.id,
      leadId: d.lead.id,
      printedName: 'Lena Lead',
      signatureText: 'Lena Lead',
      answersSha256: sha('answers'),
      evidenceSha256: sha('evidence'),
      ip: '203.0.113.7',
      userAgent: 'Test browser',
      acknowledgments: [{ agreementVersionId: firm.versionId, ...ACKS[0], checked: true }],
      agreements: {
        create: [{ agreementVersionId: firm.versionId, bodySha256: firm.bodySha256 }],
      },
    },
  });

/** Submits with whatever evidence is given (none: the three signer fields stay null). */
const submit = (
  tx: TxClient,
  id: string,
  evidence: { name: string; at: Date; ip: string | null; ua: string | null } | null,
) =>
  tx.intakeSubmission.update({
    where: { id },
    data: {
      submittedAt: new Date(),
      ...(evidence
        ? {
            signerName: evidence.name,
            signedAt: evidence.at,
            signerIp: evidence.ip,
            signerUserAgent: evidence.ua,
          }
        : {}),
    },
  });

beforeAll(async () => {
  firms.sw = await makeFirm('sw');
  firms.none = await makeFirm('none');
  firms.off = await makeFirm('off');
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), db.disconnect()]);
});

describe('Require Signature off', () => {
  it('lets a submit through with no signature, and the signer fields stay null', async () => {
    await setSwitch(firms.sw, false);
    const d = await newDraft(firms.sw);
    const submitted = await inFirm(firms.sw, (tx) => submit(tx, d.submission.id, null));
    expect(submitted.submittedAt).not.toBeNull();
    expect(submitted).toMatchObject({ signerName: null, signerIp: null, signerUserAgent: null });
  });

  it('still refuses a signature that does not match (wrong name or time)', async () => {
    await setSwitch(firms.sw, false);
    for (const change of [{ name: 'Someone Else' }, { at: new Date('2000-01-01') }]) {
      const d = await newDraft(firms.sw);
      await expect(
        inFirm(firms.sw, async (tx) => {
          const sig = await signIn(firms.sw, tx, d);
          return submit(tx, d.submission.id, {
            name: sig.printedName,
            at: sig.signedAt,
            ip: sig.ip,
            ua: sig.userAgent,
            ...change,
          });
        }),
      ).rejects.toThrow(NEEDS);
    }
  });

  it('still accepts a correct signature', async () => {
    await setSwitch(firms.sw, false);
    const d = await newDraft(firms.sw);
    const submitted = await inFirm(firms.sw, async (tx) => {
      const sig = await signIn(firms.sw, tx, d);
      return submit(tx, d.submission.id, {
        name: sig.printedName,
        at: sig.signedAt,
        ip: sig.ip,
        ua: sig.userAgent,
      });
    });
    expect(submitted.signerName).toBe('Lena Lead');
  });
});

describe('Require Signature on, or no settings row', () => {
  it('refuses a submit without a signature when the switch is on', async () => {
    await setSwitch(firms.sw, true);
    const d = await newDraft(firms.sw);
    const failure = await inFirm(firms.sw, (tx) => submit(tx, d.submission.id, null)).catch(
      (e: { message: string; meta?: unknown }) => e,
    );
    expect(String((failure as Error).message)).toMatch(NEEDS);
    expect(JSON.stringify(failure)).toMatch(/23514|check_violation/);
  });

  it('refuses it when the firm has no settings row (on by default)', async () => {
    const d = await newDraft(firms.none);
    await expect(inFirm(firms.none, (tx) => submit(tx, d.submission.id, null))).rejects.toThrow(
      NEEDS,
    );
  });
});

describe('A service with its client agreement off (Appointments Review 4 R10)', () => {
  it('is on (signing needed) for a new service', async () => {
    const form = await db.forBusiness(firms.off.id).intakeForm.findUniqueOrThrow({
      where: { id: firms.off.formId },
    });
    const service = await db.forBusiness(firms.off.id).service.findUniqueOrThrow({
      where: { id: form.serviceId },
    });
    expect(service.agreementOff).toBe(false);
  });

  it('lets a submit through with no signature, even with Require Signature on', async () => {
    await setSwitch(firms.off, true);
    await setServiceOff(firms.off, true);
    const d = await newDraft(firms.off);
    const submitted = await inFirm(firms.off, (tx) => submit(tx, d.submission.id, null));
    expect(submitted.submittedAt).not.toBeNull();
    expect(submitted).toMatchObject({ signerName: null, signerIp: null, signerUserAgent: null });
  });

  it('lets it through with no settings row too (Require Signature on by default)', async () => {
    const firm = await makeFirm('off-none');
    await setServiceOff(firm, true);
    const d = await newDraft(firm);
    const submitted = await inFirm(firm, (tx) => submit(tx, d.submission.id, null));
    expect(submitted.submittedAt).not.toBeNull();
  });

  it('still refuses a signature that is given and does not match', async () => {
    await setSwitch(firms.off, true);
    await setServiceOff(firms.off, true);
    for (const change of [{ name: 'Someone Else' }, { at: new Date('2000-01-01') }]) {
      const d = await newDraft(firms.off);
      await expect(
        inFirm(firms.off, async (tx) => {
          const sig = await signIn(firms.off, tx, d);
          return submit(tx, d.submission.id, {
            name: sig.printedName,
            at: sig.signedAt,
            ip: sig.ip,
            ua: sig.userAgent,
            ...change,
          });
        }),
      ).rejects.toThrow(NEEDS);
    }
  });

  it('still accepts a correct signature that is given', async () => {
    await setSwitch(firms.off, true);
    await setServiceOff(firms.off, true);
    const d = await newDraft(firms.off);
    const submitted = await inFirm(firms.off, async (tx) => {
      const sig = await signIn(firms.off, tx, d);
      return submit(tx, d.submission.id, {
        name: sig.printedName,
        at: sig.signedAt,
        ip: sig.ip,
        ua: sig.userAgent,
      });
    });
    expect(submitted.signerName).toBe('Lena Lead');
  });

  it('refuses a submit without a signature again once the service is back on', async () => {
    await setSwitch(firms.off, true);
    await setServiceOff(firms.off, false);
    const d = await newDraft(firms.off);
    await expect(inFirm(firms.off, (tx) => submit(tx, d.submission.id, null))).rejects.toThrow(
      NEEDS,
    );
  });

  it("another firm cannot turn a firm's service off", async () => {
    const form = await db.forBusiness(firms.off.id).intakeForm.findUniqueOrThrow({
      where: { id: firms.off.formId },
    });
    const updated = await db
      .forBusiness(firms.sw.id)
      .service.updateMany({ where: { id: form.serviceId }, data: { agreementOff: true } });
    expect(updated.count).toBe(0);
  });
});

describe("A lead's Terms and Privacy acceptance on an unsigned submit (Appointments Review 4 R10)", () => {
  const ACCEPTS = /acceptance of the firm's current Terms and Privacy/;
  /** A firm whose one service has its agreement off, with Terms and Privacy version 1 published. */
  async function legalFirm(tag: string) {
    const firm = await makeFirm(tag);
    await setServiceOff(firm, true);
    const user = randomUUID();
    await runInScope(owner, { kind: 'platform' }, (tx) =>
      tx.user.create({
        data: {
          id: user,
          cognitoSub: user,
          pool: 'STAFF',
          email: `${user}@iss.test`,
          name: 'Fake',
        },
      }),
    );
    const publish = (kind: 'TERMS' | 'PRIVACY', version: number) =>
      runInScope(owner, { kind: 'business', businessId: firm.id }, (tx) =>
        tx.firmLegalDocument.create({
          data: {
            businessId: firm.id,
            kind,
            version,
            body: 'Synthetic. Not legal text.',
            publishedByUserId: user,
          },
        }),
      );
    const terms = await publish('TERMS', 1);
    const privacy = await publish('PRIVACY', 1);
    return { firm, terms, privacy, publish };
  }
  const accept = (firm: Firm, tx: TxClient, submissionId: string, legalDocumentId: string) =>
    tx.intakeLegalAcceptance.create({
      data: {
        businessId: firm.id,
        submissionId,
        legalDocumentId,
        // Any value sent is replaced by the transaction's time.
        acceptedAt: new Date('2020-01-01T00:00:00.000Z'),
        ip: '203.0.113.9',
        userAgent: 'Test browser',
      },
    });

  it('an unsigned submit with both current versions accepted in the same transaction goes through', async () => {
    const { firm, terms, privacy } = await legalFirm('legal-ok');
    await setSwitch(firm, true);
    const d = await newDraft(firm);
    const submitted = await inFirm(firm, async (tx) => {
      await accept(firm, tx, d.submission.id, terms.id);
      await accept(firm, tx, d.submission.id, privacy.id);
      return submit(tx, d.submission.id, null);
    });
    expect(submitted.submittedAt).not.toBeNull();
    expect(submitted.signerName).toBeNull();
    const rows = await db.forBusiness(firm.id).intakeLegalAcceptance.findMany({
      where: { submissionId: d.submission.id },
      orderBy: { legalDocumentId: 'asc' },
    });
    expect(rows.map((r) => r.legalDocumentId).sort()).toEqual([terms.id, privacy.id].sort());
    for (const r of rows) {
      expect(r).toMatchObject({ ip: '203.0.113.9', userAgent: 'Test browser' });
      expect(r.acceptedAt.getTime()).toBe(submitted.submittedAt!.getTime());
    }
  });

  it('is refused without the acceptance, with only one, or with one from an earlier transaction', async () => {
    const { firm, terms, privacy } = await legalFirm('legal-no');
    const none = await newDraft(firm);
    await expect(inFirm(firm, (tx) => submit(tx, none.submission.id, null))).rejects.toThrow(
      ACCEPTS,
    );
    const one = await newDraft(firm);
    await expect(
      inFirm(firm, async (tx) => {
        await accept(firm, tx, one.submission.id, terms.id);
        return submit(tx, one.submission.id, null);
      }),
    ).rejects.toThrow(ACCEPTS);
    const earlier = await newDraft(firm);
    await inFirm(firm, async (tx) => {
      await accept(firm, tx, earlier.submission.id, terms.id);
      await accept(firm, tx, earlier.submission.id, privacy.id);
    });
    await expect(inFirm(firm, (tx) => submit(tx, earlier.submission.id, null))).rejects.toThrow(
      ACCEPTS,
    );
  });

  it('is refused when an accepted version is no longer the current one', async () => {
    const { firm, terms, privacy, publish } = await legalFirm('legal-old');
    await publish('TERMS', 2);
    const d = await newDraft(firm);
    await expect(
      inFirm(firm, async (tx) => {
        await accept(firm, tx, d.submission.id, terms.id);
        await accept(firm, tx, d.submission.id, privacy.id);
        return submit(tx, d.submission.id, null);
      }),
    ).rejects.toThrow(ACCEPTS);
  });

  it('a signed submit needs no acceptance rows (it keeps the versions on the signature)', async () => {
    const { firm } = await legalFirm('legal-signed');
    const d = await newDraft(firm);
    const submitted = await inFirm(firm, async (tx) => {
      const sig = await signIn(firm, tx, d);
      return submit(tx, d.submission.id, {
        name: sig.printedName,
        at: sig.signedAt,
        ip: sig.ip,
        ua: sig.userAgent,
      });
    });
    expect(submitted.signerName).toBe('Lena Lead');
  });

  it('accepts only on a draft version', async () => {
    const { firm, terms, privacy, publish } = await legalFirm('legal-draft');
    const d = await newDraft(firm);
    await inFirm(firm, async (tx) => {
      await accept(firm, tx, d.submission.id, terms.id);
      await accept(firm, tx, d.submission.id, privacy.id);
      return submit(tx, d.submission.id, null);
    });
    const newer = await publish('TERMS', 2);
    await expect(inFirm(firm, (tx) => accept(firm, tx, d.submission.id, newer.id))).rejects.toThrow(
      /only a draft version/,
    );
  });

  it('rows are insert-only, even for the owner role', async () => {
    const { firm, terms, privacy } = await legalFirm('legal-io');
    const d = await newDraft(firm);
    await inFirm(firm, async (tx) => {
      await accept(firm, tx, d.submission.id, terms.id);
      await accept(firm, tx, d.submission.id, privacy.id);
      return submit(tx, d.submission.id, null);
    });
    const row = await db.forBusiness(firm.id).intakeLegalAcceptance.findFirstOrThrow({
      where: { submissionId: d.submission.id },
    });
    await expect(
      db
        .forBusiness(firm.id)
        .intakeLegalAcceptance.update({ where: { id: row.id }, data: { ip: '198.51.100.1' } }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.forBusiness(firm.id).intakeLegalAcceptance.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      runInScope(owner, { kind: 'business', businessId: firm.id }, (tx) =>
        tx.intakeLegalAcceptance.update({ where: { id: row.id }, data: { ip: '198.51.100.1' } }),
      ),
    ).rejects.toThrow(/insert-only/);
    await expect(
      runInScope(owner, { kind: 'business', businessId: firm.id }, (tx) =>
        tx.intakeLegalAcceptance.deleteMany({ where: { submissionId: d.submission.id } }),
      ),
    ).rejects.toThrow(/insert-only/);
  });

  it("another firm cannot read a firm's acceptances or write one into it", async () => {
    const { firm, terms, privacy } = await legalFirm('legal-iso');
    const d = await newDraft(firm);
    await inFirm(firm, async (tx) => {
      await accept(firm, tx, d.submission.id, terms.id);
      await accept(firm, tx, d.submission.id, privacy.id);
    });
    expect(
      await db.forBusiness(firm.id).intakeLegalAcceptance.count({
        where: { submissionId: d.submission.id },
      }),
    ).toBe(2);
    expect(
      await db.forBusiness(firms.sw.id).intakeLegalAcceptance.findMany({
        where: { submissionId: d.submission.id },
      }),
    ).toEqual([]);
    const fresh = await newDraft(firm);
    await expect(
      inFirm(firms.sw, (tx) => accept(firm, tx, fresh.submission.id, terms.id)),
    ).rejects.toThrow();
    expect(
      await db.forBusiness(firm.id).intakeLegalAcceptance.count({
        where: { submissionId: fresh.submission.id },
      }),
    ).toBe(0);
  });
});
