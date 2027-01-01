// Tax Returns Review 3 (Dec 13; migration tax_r3_extension_delivery_intake): an extension per
// jurisdiction (Correction-N1), protected PDF attachments in the new-message email (F05) and an
// intake linked to its tax return, received once (Missing 05). Runs as the app role.
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
let returnId = '';
let otherReturnId = '';
let engagementId = '';
let formId = '';

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const newReturn = (clientId: string) =>
  A().taxReturn.create({
    data: { businessId: f.firmA, clientId, taxYear: 2025, filingType: 'INDIVIDUAL' },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 'r3tdb');
  returnId = (await newReturn(f.clientA)).id;
  const other = await A().client.create({
    data: { businessId: f.firmA, displayName: 'Other client (fake)' },
  });
  otherReturnId = (await newReturn(other.id)).id;
  const service = await A().service.create({
    data: { businessId: f.firmA, kind: 'ANNUAL_TAX', name: 'Annual Tax (fake)' },
  });
  engagementId = (
    await A().engagement.create({
      data: { businessId: f.firmA, clientId: f.clientA, serviceId: service.id, title: '2025' },
    })
  ).id;
  formId = (
    await A().intakeForm.create({
      data: {
        businessId: f.firmA,
        serviceId: service.id,
        version: 1,
        title: 'Organizer (fake)',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    })
  ).id;
});

describe('Correction-N1: an extension per jurisdiction', () => {
  it('keeps the day, the confirmation and the new deadline on one filing', async () => {
    const ga = await A().taxReturnFiling.create({
      data: { businessId: f.firmA, taxReturnId: returnId, jurisdiction: 'GA' },
    });
    const saved = await A().taxReturnFiling.update({
      where: { id: ga.id },
      data: {
        extensionFiledOn: day('2026-04-10'),
        extendedDueOn: day('2026-10-15'),
        extensionConfirmation: 'GA-EXT-12345',
      },
    });
    expect(saved).toMatchObject({ extensionConfirmation: 'GA-EXT-12345' });
    // The return's own deadline and extension are untouched by a state's.
    const r = await A().taxReturn.findUniqueOrThrow({ where: { id: returnId } });
    expect(r.extendedDueOn).toBeNull();
  });

  it('refuses a half extension, a deadline before the filing day and a bad confirmation', async () => {
    const ny = await A().taxReturnFiling.create({
      data: { businessId: f.firmA, taxReturnId: returnId, jurisdiction: 'NY' },
    });
    const save = (data: Record<string, unknown>) =>
      A().taxReturnFiling.update({ where: { id: ny.id }, data });
    expect(await failure(save({ extensionFiledOn: day('2026-04-10') }))).toMatch(
      /check constraint/i,
    );
    expect(
      await failure(
        save({ extensionFiledOn: day('2026-04-10'), extendedDueOn: day('2026-04-01') }),
      ),
    ).toMatch(/check constraint/i);
    expect(await failure(save({ extensionConfirmation: 'NY-1' }))).toMatch(/check constraint/i);
    for (const bad of ['', ' NY-1', 'x'.repeat(65)]) {
      expect(
        await failure(
          save({
            extensionFiledOn: day('2026-04-10'),
            extendedDueOn: day('2026-10-15'),
            extensionConfirmation: bad,
          }),
        ),
      ).toMatch(/check constraint/i);
    }
  });
});

describe('F05: protected PDF attachments', () => {
  it('are off by default and go only with the links (firm and message)', async () => {
    const s = await A().messageSettings.create({ data: { businessId: f.firmA } });
    expect(s.clientEmailAttachesDocuments).toBe(false);
    expect(
      await failure(
        A().messageSettings.update({
          where: { businessId: f.firmA },
          data: { clientEmailAttachesDocuments: true, clientEmailIncludesDocuments: false },
        }),
      ),
    ).toMatch(/check constraint/i);
    await expect(
      A().messageSettings.update({
        where: { businessId: f.firmA },
        data: { clientEmailAttachesDocuments: true, clientEmailIncludesDocuments: true },
      }),
    ).resolves.toMatchObject({ clientEmailAttachesDocuments: true });

    const threadId = (
      await A().messageThread.create({
        data: { businessId: f.firmA, clientId: f.clientA, subject: 'Return (fake)' },
      })
    ).id;
    const post = (data: Record<string, unknown>) =>
      A().message.create({
        data: {
          businessId: f.firmA,
          threadId,
          senderUserId: f.memberA,
          direction: 'FIRM_TO_CLIENT',
          body: 'Your return is ready (fake)',
          ...data,
        },
      });
    expect(
      await failure(
        post({
          emailNotice: true,
          emailIncludesBody: false,
          emailIncludesDocuments: false,
          emailAttachesDocuments: true,
        }),
      ),
    ).toMatch(/messages_attach_with_links/);
    await expect(
      post({
        emailNotice: true,
        emailIncludesBody: false,
        emailIncludesDocuments: true,
        emailAttachesDocuments: true,
      }),
    ).resolves.toMatchObject({ emailAttachesDocuments: true });
  });

  it("keeps the client's saved choice, null meaning the firm's", async () => {
    const saved = await A().clientMessagePreference.create({
      data: {
        businessId: f.firmA,
        clientId: f.clientA,
        emailAttachesDocuments: true,
        updatedByUserId: f.memberA,
      },
    });
    expect(saved.emailAttachesDocuments).toBe(true);
    expect(saved.emailIncludesDocuments).toBeNull();
  });
});

describe('Missing 05: an intake linked to its return', () => {
  const newIntake = (data: Record<string, unknown> = {}) =>
    A().intake.create({ data: { businessId: f.firmA, formId, engagementId, ...data } });

  it("links only to a return of the engagement's own client", async () => {
    await expect(newIntake({ taxReturnId: returnId })).resolves.toMatchObject({
      taxReturnId: returnId,
    });
    expect(await failure(newIntake({ taxReturnId: otherReturnId }))).toMatch(/own client/);
    expect(
      await failure(
        A().intake.create({ data: { businessId: f.firmA, formId, taxReturnId: returnId } }),
      ),
    ).toMatch(/own client/);
    const later = await newIntake();
    expect(
      await failure(
        A().intake.update({ where: { id: later.id }, data: { taxReturnId: otherReturnId } }),
      ),
    ).toMatch(/own client/);
  });

  it('is received once, with its return, and then stays with it', async () => {
    const i = await newIntake();
    expect(
      await failure(
        A().intake.update({ where: { id: i.id }, data: { returnReceivedAt: new Date() } }),
      ),
    ).toMatch(/check constraint/i);
    const received = await A().intake.update({
      where: { id: i.id },
      data: { taxReturnId: returnId, returnReceivedAt: new Date() },
    });
    expect(received.returnReceivedAt).not.toBeNull();
    for (const data of [{ returnReceivedAt: new Date() }, { returnReceivedAt: null }]) {
      expect(await failure(A().intake.update({ where: { id: i.id }, data }))).toMatch(
        /stays with its return/,
      );
    }
    const second = await newReturn(f.clientA);
    expect(
      await failure(A().intake.update({ where: { id: i.id }, data: { taxReturnId: second.id } })),
    ).toMatch(/stays with its return/);
  });

  it("is never linked to another firm's return", async () => {
    expect(await B().intake.findMany({ where: { taxReturnId: { not: null } } })).toEqual([]);
  });
});
