// End-to-end over the real database, Templates M09: Use in Firm Sign makes a draft request from
// the Firm Sign template an approved Engagement Agreement is linked to. The agreement's words,
// filled for the client, become the request's email (still editable), and the use is recorded on
// the agreement. Only an Active agreement the sender may use, linked to that Firm Sign template,
// is accepted; another firm's is never found. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGREEMENT_WORDS } from '../../src/esign/templates/template-use.service.js';
import type { AgreementWords } from '../../src/esign/templates/template-use.service.js';
import { type EsignDbWorld, esignDbWorld, readyDraft } from './esign-db.js';

let w: EsignDbWorld;
const esign = '/api/v1/esign';
const templates = '/api/v1/business/templates';
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

let esignTemplateId: string;

beforeAll(async () => {
  w = await esignDbWorld('m09-agreement');
  const owner = w.a.people.owner;
  const d = await readyDraft(w, w.a, 'Fake agreement source', { upload: true });
  const saved = await w.call('post', `${esign}/requests/${d.id}/save-as-template`, owner, {
    name: 'Fake engagement letter',
    visibility: 'FIRM',
  });
  expect(saved.status).toBe(201);
  esignTemplateId = (saved.body as { id: string }).id;
});
afterAll(async () => {
  await w?.close();
});

const agreement = async (body: object = {}) => {
  const made = await w.call('post', templates, w.a.people.owner, {
    kind: 'ENGAGEMENT_AGREEMENT',
    name: `Fake agreement ${crypto.randomUUID().slice(0, 8)}`,
    status: 'ACTIVE',
    access: 'TEAM',
    subject: 'Your engagement letter, [Client Full Name]',
    body: '<p>Hello [Client Full Name], please review and sign your engagement letter.</p>',
    ...body,
  });
  expect(made.status).toBe(201);
  return (made.body as { id: string }).id;
};
const link = async (templateId: string) => {
  const res = await w.call('post', '/api/v1/business/template-links/esign', w.a.people.owner, {
    templateId,
    esignTemplateId,
  });
  expect(res.status).toBe(201);
};
const use = (agreementTemplateId: string, who = w.a.people.staff) =>
  w.call('post', `${esign}/templates/${esignTemplateId}/use`, who, {
    clientId: w.a.ids.client,
    agreementTemplateId,
  });

describe('M09: Use in Firm Sign from an approved agreement', () => {
  it("the agreement's words, filled for the client, are the request's email; the use is recorded", async () => {
    const id = await agreement();
    await link(id);
    const res = await use(id);
    expect(res.status).toBe(201);
    const requestId = (res.body as { id: string }).id;
    const row = await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: { status: true, templateId: true, emailSubject: true, emailMessage: true },
      }),
    );
    const client = `Fake Client m09-agreement-a`;
    expect(row.status).toBe('DRAFT');
    expect(row.templateId).toBe(esignTemplateId);
    expect(row.emailSubject).toBe(`Your engagement letter, ${client}`);
    expect(row.emailMessage).toBe(
      `Hello ${client}, please review and sign your engagement letter.`,
    );
    const uses = await w.inFirm(w.a.id, (tx) =>
      tx.messageTemplateUse.findMany({ where: { templateId: id } }),
    );
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({
      version: 1,
      entityType: 'esign_request',
      entityId: requestId,
      usedByUserId: w.a.people.staff.id,
    });
  });

  it('no raw [Field] reaches the signer: the signing link is the email’s button, a missing value is refused', async () => {
    const starter = await agreement({
      body: '<p>Please review and sign it securely here: [Signature Link].</p>',
    });
    await link(starter);
    const made = await use(starter);
    expect(made.status).toBe(201);
    const row = await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.findUniqueOrThrow({
        where: { id: (made.body as { id: string }).id },
        select: { emailMessage: true },
      }),
    );
    expect(row.emailMessage).toBe(
      'Please review and sign it securely here: use the button in this email.',
    );

    // The service comes from the request's own; with none chosen, nothing is made.
    const service = await agreement({ body: '<p>Your agreement for [Service Name].</p>' });
    await link(service);
    const before = await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.count({ where: { templateId: esignTemplateId } }),
    );
    const refused = await use(service);
    expect([refused.status, code(refused)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(JSON.stringify(refused.body)).toContain('[Service Name]');
    expect(
      await w.inFirm(w.a.id, (tx) =>
        tx.esignRequest.count({ where: { templateId: esignTemplateId } }),
      ),
    ).toBe(before);
  });

  it('when the use cannot be saved, no draft is left either', async () => {
    const id = await agreement();
    await link(id);
    const made = () =>
      w.inFirm(w.a.id, (tx) => tx.esignRequest.count({ where: { templateId: esignTemplateId } }));
    const before = await made();
    const words = w.app.get<AgreementWords>(AGREEMENT_WORDS, { strict: false });
    const failing = vi
      .spyOn(words, 'recordAgreementUse')
      .mockRejectedValueOnce(new Error('Fake: the use was not saved'));
    try {
      expect((await use(id)).status).toBe(500);
      expect(failing).toHaveBeenCalledTimes(1);
    } finally {
      failing.mockRestore();
    }
    expect(await made()).toBe(before);
    expect((await use(id)).status).toBe(201);
    expect(await made()).toBe(before + 1);
  });

  it('only an active agreement linked to this Firm Sign template; nothing is made otherwise', async () => {
    // Counted from this file's own Firm Sign template: other files make requests in the same firm.
    const before = await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.count({ where: { templateId: esignTemplateId } }),
    );
    // A draft agreement is not approved.
    const draft = await agreement({ status: 'DRAFT' });
    await link(draft);
    expect([(await use(draft)).status, code(await use(draft))]).toEqual([404, 'NOT_FOUND']);
    // An active agreement not linked to this Firm Sign template.
    const unlinked = await agreement();
    expect((await use(unlinked)).status).toBe(404);
    // Another person's private agreement.
    const mine = await agreement({ access: 'PRIVATE' });
    await link(mine);
    expect((await use(mine)).status).toBe(404);
    // An unknown id.
    expect((await use(crypto.randomUUID())).status).toBe(404);
    expect(
      await w.inFirm(w.a.id, (tx) =>
        tx.esignRequest.count({ where: { templateId: esignTemplateId } }),
      ),
    ).toBe(before);
  });

  it("another firm neither reaches this firm's agreement nor its Firm Sign template", async () => {
    const id = await agreement();
    await link(id);
    const res = await w.call(
      'post',
      `${esign}/templates/${esignTemplateId}/use`,
      w.b.people.owner,
      { agreementTemplateId: id },
    );
    expect(res.status).toBe(404);
    const uses = await w.inFirm(w.a.id, (tx) =>
      tx.messageTemplateUse.findMany({ where: { templateId: id } }),
    );
    expect(uses).toHaveLength(0);
  });
});
