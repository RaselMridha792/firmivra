// Intake Forms Review 3 R2-19b/21 (migration intake_r3_client_secure_link, Rasel's written
// approval, Dec 19): a client's own file through the secure link of the intake emailed to them.
// A client file answering an intake with no signed-in uploader is taken only for the client's
// open intake, not past its expiry, with a live link, while the client is not archived. Portal
// uploads (with their login) keep their own rules. Runs as the app role under RLS. Synthetic data
// only.
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hours = (h: number) => new Date(Date.now() + h * 3_600_000);
const ids = { formA: '', serviceA: '', formB: '', engagementB: '' };
const LIVE_LINK = /client's open intake with a live link/;

/** A client of firm A with an ACTIVE engagement of the form's service. */
async function newClient(): Promise<{ client: string; engagement: string }> {
  return runInScope(owner, { kind: 'business', businessId: f.firmA }, async (tx) => {
    const client = await tx.client.create({
      data: { businessId: f.firmA, displayName: 'Fake Client' },
    });
    const engagement = await tx.engagement.create({
      data: {
        businessId: f.firmA,
        clientId: client.id,
        serviceId: ids.serviceA,
        title: 'Tax (fake)',
        status: 'ACTIVE',
      },
    });
    return { client: client.id, engagement: engagement.id };
  });
}

/** The client's intake sent by email, with a live secure link (48 hours) unless `extra` says. */
async function emailed(engagementId: string, extra: object = {}): Promise<string> {
  const intake = await A().intake.create({
    data: {
      businessId: f.firmA,
      formId: ids.formA,
      engagementId,
      deliveryChannel: 'EMAIL',
      accessTokenHash: sha(randomUUID()),
      accessTokenExpiresAt: hours(48),
      ...extra,
    },
  });
  return intake.id;
}

const file = (
  to: { client: string; engagement: string },
  intakeId: string | null,
  extra: object = {},
) => ({
  businessId: f.firmA,
  clientId: to.client,
  engagementId: to.engagement,
  intakeId,
  intakeSlot: intakeId ? 'governmentId' : null,
  direction: 'CLIENT_TO_FIRM' as const,
  fileName: 'id.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
  sha256: sha(randomUUID()),
  s3Key: `tenant/${f.firmA}/documents/${randomUUID()}`,
  ...extra,
});

beforeAll(async () => {
  f = await createTwoFirms(owner, 'r3cl');
  for (const [key, businessId] of [
    ['A', f.firmA],
    ['B', f.firmB],
  ] as const) {
    const made = await runInScope(owner, { kind: 'business', businessId }, async (tx) => {
      const service = await tx.service.create({
        data: { businessId, kind: 'ANNUAL_TAX', name: `Tax ${randomUUID().slice(0, 6)}` },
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
      const engagement = await tx.engagement.create({
        data: {
          businessId,
          clientId: key === 'A' ? f.clientA : f.clientB,
          serviceId: service.id,
          title: 'Tax (fake)',
          status: 'ACTIVE',
        },
      });
      return { service: service.id, form: form.id, engagement: engagement.id };
    });
    if (key === 'A') {
      ids.serviceA = made.service;
      ids.formA = made.form;
    } else {
      ids.formB = made.form;
      ids.engagementB = made.engagement;
    }
  }
});

describe("a client's file through the secure link", () => {
  it("is taken for the client's open intake with a live link, and leaves it only while open", async () => {
    const to = await newClient();
    const intake = await emailed(to.engagement);
    const made = await A().document.create({ data: file(to, intake) });
    expect(made).toMatchObject({
      intakeId: intake,
      intakeSlot: 'governmentId',
      uploadedByUserId: null,
      scanStatus: 'PENDING',
    });
    // Its scan result is still written.
    await expect(
      A().document.update({
        where: { id: made.id },
        data: { scanStatus: 'CLEAN', scannedAt: new Date() },
      }),
    ).resolves.toMatchObject({ scanStatus: 'CLEAN' });
    // Taken out of the form while it is open; it stays one of the client's documents.
    const second = await A().document.create({ data: file(to, intake) });
    await expect(
      A().document.update({ where: { id: second.id }, data: { intakeId: null, intakeSlot: null } }),
    ).resolves.toMatchObject({ intakeId: null, clientId: to.client });
    await A().intake.update({ where: { id: intake }, data: { status: 'SUBMITTED' } });
    expect(
      await failure(
        A().document.update({ where: { id: made.id }, data: { intakeId: null, intakeSlot: null } }),
      ),
    ).toMatch(/only leaves its intake/);
  });

  it('is refused once the link is off or expired, or the intake is closed', async () => {
    const to = await newClient();
    // The link expired.
    const expired = await emailed(to.engagement);
    await A().intake.update({ where: { id: expired }, data: { accessTokenExpiresAt: hours(-1) } });
    expect(await failure(A().document.create({ data: file(to, expired) }))).toMatch(LIVE_LINK);
    // The firm turned the link off.
    const off = await emailed(to.engagement);
    await A().intake.update({
      where: { id: off },
      data: { accessTokenHash: null, accessTokenExpiresAt: null },
    });
    expect(await failure(A().document.create({ data: file(to, off) }))).toMatch(LIVE_LINK);
    // The intake is no longer open (submitted, completed, expired, archived).
    for (const status of ['SUBMITTED', 'COMPLETED', 'EXPIRED', 'ARCHIVED'] as const) {
      const closed = await emailed(to.engagement, { status });
      expect(await failure(A().document.create({ data: file(to, closed) }))).toMatch(/open intake/);
    }
  });

  it('is refused for an archived client, and for another engagement or client', async () => {
    const archived = await newClient();
    const archivedIntake = await emailed(archived.engagement);
    await A().client.update({ where: { id: archived.client }, data: { archivedAt: new Date() } });
    expect(await failure(A().document.create({ data: file(archived, archivedIntake) }))).toMatch(
      LIVE_LINK,
    );
    const to = await newClient();
    const someoneElse = await newClient();
    const theirs = await emailed(someoneElse.engagement);
    expect(await failure(A().document.create({ data: file(to, theirs) }))).toMatch(
      /open intake of its engagement/,
    );
  });

  it("leaves portal uploads to their own rules: a login's file needs no link", async () => {
    const to = await newClient();
    const portal = await A().intake.create({
      data: { businessId: f.firmA, formId: ids.formA, engagementId: to.engagement },
    });
    // No link on the intake: a file with no uploader is refused, the login's own is taken.
    expect(await failure(A().document.create({ data: file(to, portal.id) }))).toMatch(LIVE_LINK);
    await expect(
      A().document.create({ data: file(to, portal.id, { uploadedByUserId: randomUUID() }) }),
    ).resolves.toMatchObject({ intakeId: portal.id });
    // A plain client file (no intake) is untouched by the link rule.
    await expect(A().document.create({ data: file(to, null) })).resolves.toMatchObject({
      intakeId: null,
    });
  });

  it("refuses another firm's intake, and another firm sees none of them", async () => {
    const to = await newClient();
    const intakeB = await runInScope(owner, { kind: 'business', businessId: f.firmB }, (tx) =>
      tx.intake.create({
        data: {
          businessId: f.firmB,
          formId: ids.formB,
          engagementId: ids.engagementB,
          deliveryChannel: 'EMAIL',
          accessTokenHash: sha(randomUUID()),
          accessTokenExpiresAt: hours(48),
        },
      }),
    );
    expect(await failure(A().document.create({ data: file(to, intakeB.id) }))).toMatch(
      /foreign key|open intake/,
    );
    const intake = await emailed(to.engagement);
    const mine = await A().document.create({ data: file(to, intake) });
    expect(await B().document.findUnique({ where: { id: mine.id } })).toBeNull();
    expect(await A().document.findUnique({ where: { id: mine.id } })).not.toBeNull();
  });
});
