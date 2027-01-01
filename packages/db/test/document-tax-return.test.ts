// Client Portal Review 3 R09 (migration r09_document_tax_return, the owner's approval Dec 17): a
// client's general upload keeps the return the client picked. Only that same client's return, in
// that firm; a return a file names is never deleted under it. Runs as the app role. Synthetic.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import {
  connect,
  createEngagement,
  createTwoFirms,
  failure,
  type TwoFirms,
} from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
let engagementId = '';
let returnId = '';
let otherClientReturnId = '';
let firmBReturnId = '';
const A = () => db.forBusiness(f.firmA);

/** A client's upload to client A's engagement in firm A. */
const upload = (data: { taxReturnId?: string | null } = {}) =>
  A().document.create({
    data: {
      businessId: f.firmA,
      clientId: f.clientA,
      engagementId,
      direction: 'CLIENT_TO_FIRM',
      fileName: 'form-1120-support.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      sha256: 'c'.repeat(64),
      s3Key: `tenant/${f.firmA}/documents/${randomUUID()}`,
      ...data,
    },
  });

const newReturn = (businessId: string, clientId: string, taxYear = 2025) =>
  db
    .forBusiness(businessId)
    .taxReturn.create({ data: { businessId, clientId, taxYear, filingType: 'BUSINESS' } });

beforeAll(async () => {
  f = await createTwoFirms(owner, 'r09dtr');
  engagementId = await createEngagement(owner, f.firmA, f.clientA, 'ANNUAL_TAX');
  returnId = (await newReturn(f.firmA, f.clientA)).id;
  const other = await A().client.create({
    data: { businessId: f.firmA, displayName: 'Another client (fake)' },
  });
  otherClientReturnId = (await newReturn(f.firmA, other.id)).id;
  firmBReturnId = (await newReturn(f.firmB, f.clientB)).id;
});

describe('a client upload made for a tax return', () => {
  it('keeps the return the client picked; any other upload names none', async () => {
    const forReturn = await upload({ taxReturnId: returnId });
    expect(forReturn.taxReturnId).toBe(returnId);
    expect((await upload()).taxReturnId).toBeNull();
    const linked = await A().taxReturn.findUniqueOrThrow({
      where: { id: returnId },
      select: { clientUploads: { select: { id: true } } },
    });
    expect(linked.clientUploads.map((d) => d.id)).toEqual([forReturn.id]);
  });

  it("names only the same client's return in the same firm", async () => {
    expect(await failure(upload({ taxReturnId: otherClientReturnId }))).toMatch(/foreign key/i);
    expect(await failure(upload({ taxReturnId: firmBReturnId }))).toMatch(/foreign key/i);
    expect(await failure(upload({ taxReturnId: randomUUID() }))).toMatch(/foreign key/i);
  });

  it('keeps the return it names: the return cannot be deleted under the file', async () => {
    const r = (await newReturn(f.firmA, f.clientA, 2024)).id;
    await upload({ taxReturnId: r });
    expect(await failure(A().taxReturn.delete({ where: { id: r } }))).toMatch(
      /foreign key|violates|restrict/i,
    );
  });

  it('a return named by no file can still be deleted', async () => {
    const r = (await newReturn(f.firmA, f.clientA, 2023)).id;
    await expect(A().taxReturn.delete({ where: { id: r } })).resolves.toMatchObject({ id: r });
  });
});
