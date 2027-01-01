// End-to-end over the real database (FS-008 / FS-N13): the e-signature consent is a fail-safe.
// Nothing is signed before the signer agrees to the firm's current consent text; the agreement is
// its own event, pinned to that version, and a newer version asks again. Firm B starts with no
// consent text (its send is blocked until it publishes one). Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ESIGN_DEFAULT_CONSENT_MARKDOWN } from '@firmivra/types';
import {
  type EsignDbWorld,
  type EsignFirm,
  esignDbWorld,
  linkToken,
  readyDraft,
  sentRequest,
  signerBrowser,
} from './esign-db.js';

let w: EsignDbWorld;
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
const step = (res: { body: unknown }) => (res.body as { step?: string }).step;
const signature = { printedName: 'Fake Signer', method: 'TYPED', typedSignature: 'Fake Signer' };

beforeAll(async () => {
  w = await esignDbWorld('fs008-consent-db', { bareB: true });
});
afterAll(async () => {
  await w?.close();
});

async function opened(f: EsignFirm, title: string) {
  const d = await sentRequest(w, f, title);
  const b = signerBrowser(w, f);
  const res = await b.open(await linkToken(w, f, d.id, d.signer));
  expect([res.status, step(res)]).toEqual([200, 'CONSENT']);
  return { d, b };
}

const signerEvents = (f: EsignFirm, requestId: string) =>
  w.inFirm(f.id, (tx) =>
    tx.esignEvent.findMany({
      where: { requestId, actorKind: 'SIGNER' },
      orderBy: { createdAt: 'asc' },
      select: { type: true },
    }),
  );

describe('FS-008 consent fail-safe on PostgreSQL', () => {
  it('nothing opens or signs before consent; a refusal to agree changes nothing', async () => {
    const { d, b } = await opened(w.a, 'Fake letter before consent');
    for (const [method, path, body] of [
      ['get', '/envelope', undefined],
      ['post', '/adopt', { signature }],
      ['post', '/finish', { values: [] }],
    ] as const) {
      const res = await b.call(method, path, body);
      expect([path, res.status, code(res)]).toEqual([path, 409, 'WRONG_STEP']);
    }
    const consent = await b.call('get', '/consent');
    const versionId = (consent.body as { versionId: string }).versionId;
    // Agreeing is an affirmative act: no tick, no consent.
    expect((await b.call('post', '/consent', { versionId })).status).toBe(400);
    expect((await b.call('post', '/consent', { versionId, agree: false })).status).toBe(400);
    const me = await w.inFirm(w.a.id, (tx) =>
      tx.esignRecipient.findUniqueOrThrow({ where: { id: d.signer } }),
    );
    expect(me.consentVersionId).toBeNull();
    expect((await signerEvents(w.a, d.id)).map((e) => e.type)).not.toContain('CONSENTED');
  });

  it('a newer consent version asks again; the signer is pinned to the one they agreed to', async () => {
    const { d, b } = await opened(w.a, 'Fake letter consent changes');
    const first = await b.call('get', '/consent');
    const oldId = (first.body as { versionId: string }).versionId;
    const published = await w.call(
      'post',
      '/api/v1/esign/settings/consent-versions',
      w.a.people.owner,
      { bodyMarkdown: '## Fake consent v2\n\nYou agree to sign electronically.' },
    );
    expect(published.status).toBe(201);
    const stale = await b.call('post', '/consent', { versionId: oldId, agree: true });
    expect([stale.status, code(stale)]).toEqual([409, 'CONSENT_OUTDATED']);
    const fresh = await b.call('get', '/consent');
    const newId = (fresh.body as { versionId: string }).versionId;
    expect(newId).toBe((published.body as { id: string }).id);
    expect(step(await b.call('post', '/consent', { versionId: newId, agree: true }))).toBe('SIGN');
    expect((await b.call('post', '/adopt', { signature })).status).toBe(200);
    expect(step(await b.call('post', '/finish', { values: [] }))).toBe('DONE');

    const me = await w.inFirm(w.a.id, (tx) =>
      tx.esignRecipient.findUniqueOrThrow({ where: { id: d.signer } }),
    );
    expect([me.status, me.consentVersionId]).toEqual(['SIGNED', newId]);
    // Consent and signature are separate events, consent first.
    const types = (await signerEvents(w.a, d.id)).map((e) => e.type);
    expect(types.indexOf('CONSENTED')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('CONSENTED')).toBeLessThan(types.indexOf('SIGNED'));
    expect(types.filter((t) => t === 'CONSENTED')).toHaveLength(1);
  });

  it('a firm with no consent text: the send is blocked until one is published', async () => {
    const d = await readyDraft(w, w.b, 'Fake letter without consent');
    const send = () =>
      w.call('post', `/api/v1/esign/requests/${d.id}/send`, w.b.people.owner, { confirm: true });
    const refused = await send();
    expect(refused.status).toBe(409);
    expect((refused.body as { error: { code: string; message: string } }).error).toMatchObject({
      code: 'CONSENT_NOT_PUBLISHED',
      message: 'Publish your consent text in Signing Settings.',
    });
    const versions = () =>
      w.inFirm(w.b.id, (tx) => tx.esignConsentVersion.count({ where: { businessId: w.b.id } }));
    // Nothing was published for the firm, and nothing was sent.
    expect(await versions()).toBe(0);
    const draft = await w.inFirm(w.b.id, (tx) =>
      tx.esignRequest.findUniqueOrThrow({ where: { id: d.id } }),
    );
    expect(draft.status).toBe('DRAFT');
    const published = await w.call(
      'post',
      '/api/v1/esign/settings/consent-versions',
      w.b.people.owner,
      { bodyMarkdown: ESIGN_DEFAULT_CONSENT_MARKDOWN },
    );
    expect(published.status).toBe(201);
    expect((await send()).status).toBeLessThan(300);
    expect(await versions()).toBe(1);
    // Firm A's signer link never reads firm B's consent.
    const other = signerBrowser(w, w.a);
    expect((await other.open(await linkToken(w, w.b, d.id, d.signer))).status).toBe(404);
  });
});
