// End-to-end over the real database (FS-N12 / FS-012): a correction never alters signed content.
// The original keeps its files, signatures and audit (voided); the revision is a new draft whose
// signers who had signed sign again; at its send one insert-only row records what changed (ids and
// hashes, never a value). Firm B never reaches firm A's. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EsignRequestDetail } from '@firmivra/types';
import { type EsignDbWorld, esignDbWorld, linkToken, signerBrowser } from './esign-db.js';

let w: EsignDbWorld;
const base = '/api/v1/esign/requests';
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
const step = (res: { body: unknown }) => (res.body as { step?: string }).step;
const box = { x: 0.1, y: 0.1, w: 0.3, h: 0.05 };

beforeAll(async () => {
  w = await esignDbWorld('fsn12-correct-db');
});
afterAll(async () => {
  await w?.close();
});

/** Sent: the client signs first, then an outside signer; the sender filled in a fee. */
async function twoSigners(title: string) {
  const owner = w.a.people.owner;
  const created = await w.call('post', base, owner, {
    title,
    clientId: w.a.ids.client,
    engagementId: w.a.ids.engagement,
  });
  const id = (created.body as { id: string }).id;
  await w.call('post', `${base}/${id}/documents/from-vault`, owner, { documentId: w.a.ids.vault });
  const put = await w.call('put', `${base}/${id}/recipients`, owner, {
    recipients: [
      {
        role: 'CLIENT',
        routingOrder: 1,
        who: { type: 'CLIENT_LOGIN', clientAccountId: w.a.ids.login },
        authMethod: 'LINK',
      },
      {
        role: 'SPOUSE',
        routingOrder: 2,
        who: { type: 'EXTERNAL', name: 'Fake Spouse', email: 'fake-spouse@esign.test' },
        authMethod: 'LINK',
      },
    ],
  });
  const [client, spouse] = (put.body as EsignRequestDetail).recipients.map((r) => r.id);
  await w.call('put', `${base}/${id}/fields`, owner, {
    fields: [
      { recipientId: client, type: 'SIGNATURE', pageIndex: 1, ...box },
      { recipientId: spouse, type: 'SIGNATURE', pageIndex: 1, ...box, y: 0.3 },
      { recipientId: null, type: 'TEXT', pageIndex: 0, ...box, value: 'Fake fee 100' },
    ],
  });
  const sent = await w.call('post', `${base}/${id}/send`, owner, { confirm: true });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return { id, client: client!, spouse: spouse! };
}

async function signAs(requestId: string, recipientId: string) {
  const b = signerBrowser(w, w.a);
  expect(step(await b.open(await linkToken(w, w.a, requestId, recipientId)))).toBe('CONSENT');
  const versionId = ((await b.call('get', '/consent')).body as { versionId: string }).versionId;
  expect(step(await b.call('post', '/consent', { versionId, agree: true }))).toBe('SIGN');
  const signature = { printedName: 'Fake Client', method: 'TYPED', typedSignature: 'Fake Client' };
  expect((await b.call('post', '/adopt', { signature })).status).toBe(200);
  expect(step(await b.call('post', '/finish', { values: [] }))).toBe('DONE');
}

const detail = async (id: string) =>
  (await w.call('get', `${base}/${id}`, w.a.people.owner)).body as EsignRequestDetail;

describe('FS-N12 corrections on PostgreSQL', () => {
  it('a correction keeps the signed original and asks its signer to sign the revision again', async () => {
    const owner = w.a.people.owner;
    const q = await twoSigners('Fake letter with a wrong fee');
    await signAs(q.id, q.client);
    expect((await detail(q.id)).status).toBe('PARTIALLY_SIGNED');

    const res = await w.call('post', `${base}/${q.id}/correction`, owner, {
      reason: 'Fake fee was wrong',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const draft = res.body as EsignRequestDetail;
    expect([draft.status, draft.replacesRequestId, draft.correctionVersion]).toEqual([
      'DRAFT',
      q.id,
      1,
    ]);
    // Only the signer who had signed signs again.
    expect(draft.recipients.map((r) => [r.name, r.reSignRequired, r.status])).toEqual([
      [expect.any(String), true, 'WAITING'],
      ['Fake Spouse', false, 'WAITING'],
    ]);
    expect(draft.correction).toBeNull();

    // The original: voided, its signature and signed values untouched.
    const original = await w.inFirm(w.a.id, async (tx) => ({
      request: await tx.esignRequest.findUniqueOrThrow({ where: { id: q.id } }),
      client: await tx.esignRecipient.findUniqueOrThrow({ where: { id: q.client } }),
    }));
    expect([original.request.status, original.request.replacedByRequestId]).toEqual([
      'VOIDED',
      draft.id,
    ]);
    expect([original.client.status, original.client.signatureMethod]).toEqual(['SIGNED', 'TYPED']);
    expect(original.client.signedAt).not.toBeNull();

    // Staff fix the fee and send the revision.
    const fields = draft.fields.map(({ recipientId, type, pageIndex, x, y, w, h }) => ({
      ...{ recipientId, type, pageIndex, x, y, w, h },
      ...(recipientId === null && { value: 'Fake fee 150' }),
    }));
    const saved = await w.call('put', `${base}/${draft.id}/fields`, owner, { fields });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const mailed = w.outbox.length;
    const sent = await w.call('post', `${base}/${draft.id}/send`, owner, { confirm: true });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);

    const after = await detail(draft.id);
    expect(after.correction).toMatchObject({
      version: 1,
      originalRequestId: q.id,
      reason: 'Fake fee was wrong',
      changed: { documents: 0, fields: 0, senderValues: 1 },
    });
    expect(after.correction!.beforeSha256).not.toBe(after.correction!.afterSha256);
    const rows = await w.inFirm(w.a.id, (tx) =>
      tx.esignCorrection.findMany({ where: { originalRequestId: q.id } }),
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.scope)).not.toContain('150');

    // The client's invitation says the document changed after they signed.
    const invites = w.outbox.slice(mailed).filter((m) => m.template === 'esign.request');
    expect(invites).toHaveLength(1);
    expect((invites[0]!.data as { signAgain?: boolean }).signAgain).toBe(true);

    const audits = await w.inFirm(w.a.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: w.a.id, entityId: { in: [q.id, draft.id] } },
        select: { action: true, metadata: true },
      }),
    );
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['esign.request_corrected', 'esign.correction_sent']),
    );
    expect(JSON.stringify(audits)).not.toContain('Fake fee was wrong');
  });

  it('someone put in place of a signer who had signed is not told to sign again', async () => {
    const owner = w.a.people.owner;
    const q = await twoSigners('Fake letter for another spouse');
    await signAs(q.id, q.client);
    const made = await w.call('post', `${base}/${q.id}/correction`, owner, { reason: 'Fake' });
    const draft = made.body as EsignRequestDetail;
    const put = async (change: (who: object, i: number) => object) => {
      const now = await detail(draft.id);
      const res = await w.call('put', `${base}/${draft.id}/recipients`, owner, {
        recipients: now.recipients.map((r, i) => ({
          ...{ id: r.id, kind: r.kind, role: r.role, routingOrder: r.routingOrder },
          ...{ delivery: r.delivery, authMethod: r.authMethod },
          who: change(
            r.link.type === 'EXTERNAL'
              ? { type: 'EXTERNAL', name: r.name, email: r.email }
              : r.link,
            i,
          ),
        })),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body as EsignRequestDetail).recipients.map((r) => r.reSignRequired);
    };
    // Saved as they are: the one who signed still signs again.
    expect(await put((who) => who)).toEqual([true, false]);
    const other = { type: 'EXTERNAL', name: 'Fake Newcomer', email: 'fake-newcomer@fir71.test' };
    const first = draft.recipients[0]!;
    expect(await put((who, i) => (i === 0 ? other : who))).toEqual([false, false]);
    // Put back, the one who signed does sign again.
    const back =
      first.link.type === 'EXTERNAL'
        ? { type: 'EXTERNAL', name: first.name, email: first.email }
        : first.link;
    expect(await put((who, i) => (i === 0 ? back : who))).toEqual([true, false]);
  });

  it('refuses a closed or unsent request, a bad reason, and another firm', async () => {
    const owner = w.a.people.owner;
    const q = await twoSigners('Fake letter refused corrections');
    const empty = await w.call('post', `${base}/${q.id}/correction`, owner, { reason: ' ' });
    expect(empty.status).toBe(400);
    const other = await w.call('post', `${base}/${q.id}/correction`, w.b.people.owner, {
      reason: 'Fake reason',
    });
    expect(other.status).toBe(404);
    const once = await w.call('post', `${base}/${q.id}/correction`, owner, { reason: 'Fake once' });
    expect(once.status).toBe(201);
    // Voided now: a second correction of the same original is refused.
    const twice = await w.call('post', `${base}/${q.id}/correction`, owner, {
      reason: 'Fake again',
    });
    expect([twice.status, code(twice)]).toEqual([409, 'REQUEST_CLOSED']);
    // The revision is a DRAFT: corrected only once it was sent.
    const draftId = (once.body as { id: string }).id;
    const early = await w.call('post', `${base}/${draftId}/correction`, owner, {
      reason: 'Fake early',
    });
    expect(early.status).toBe(409);
    // Firm B reads none of it.
    expect((await w.call('get', `${base}/${draftId}`, w.b.people.owner)).status).toBe(404);
    expect(
      await w.inFirm(w.b.id, (tx) =>
        tx.esignCorrection.count({ where: { originalRequestId: q.id } }),
      ),
    ).toBe(0);
  });
});
