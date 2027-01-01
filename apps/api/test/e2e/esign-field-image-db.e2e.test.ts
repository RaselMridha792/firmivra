// End-to-end over the real database (FS-007 / FS-N07): a Preparer image field prints its picture.
// The picture is stored in the request's own folder, only that request can use it, a request is
// not sent without it, and copies and templates keep it. Synthetic data only.
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EsignRequestDetail } from '@firmivra/types';
import { JPG_4X2, png } from '../unit/esign-engine-fixtures.js';
import {
  type EsignDbWorld,
  esignDbWorld,
  linkToken,
  readyDraft,
  signerBrowser,
} from './esign-db.js';

let w: EsignDbWorld;
const base = '/api/v1/esign/requests';
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
const picture = Buffer.from(png(40, 20));

beforeAll(async () => {
  w = await esignDbWorld('fsn07-image-db');
});
afterAll(async () => {
  await w?.close();
});

const add = (id: string, bytes: Uint8Array, who = w.a.people.owner) =>
  w.call('post', `${base}/${id}/field-images`, who, { png: Buffer.from(bytes).toString('base64') });
const put = (id: string, signer: string, value?: string) =>
  w.call('put', `${base}/${id}/fields`, w.a.people.owner, {
    fields: [
      { recipientId: signer, type: 'SIGNATURE', pageIndex: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.05 },
      {
        ...{ recipientId: null, type: 'PREPARER_IMAGE', pageIndex: 0, label: 'Fake seal' },
        ...{ x: 0.5, y: 0.5, w: 0.2, h: 0.1, required: false },
        ...(value && { value }),
      },
    ],
  });
const send = (id: string) =>
  w.call('post', `${base}/${id}/send`, w.a.people.owner, { confirm: true });
const imageField = (res: { body: unknown }) =>
  (res.body as EsignRequestDetail).fields.find((f) => f.type === 'PREPARER_IMAGE')!;
const content = (id: string, value: string, who = w.a.people.owner) =>
  w.call('get', `${base}/${id}/field-images/${value.slice(4)}/content`, who);

/** The see-through pictures a stored PDF holds, as width x height (each has its own mask). */
async function pictures(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.context
    .enumerateIndirectObjects()
    .flatMap(([, o]) =>
      o instanceof PDFRawStream && o.dict.has(PDFName.of('SMask'))
        ? [`${o.dict.get(PDFName.of('Width'))}x${o.dict.get(PDFName.of('Height'))}`]
        : [],
    );
}
const stored = async (requestId: string, name: string) => {
  const bytes = await w.store.read(w.a.id, w.store.keyFor(w.a.id, requestId, name));
  expect(bytes, name).not.toBeNull();
  return bytes!;
};

describe('FS-N07 Preparer image on PostgreSQL', () => {
  it('takes a real PNG only, from someone who may change the draft', async () => {
    const d = await readyDraft(w, w.a, 'Fake image checks');
    const ok = await add(d.id, picture);
    expect([ok.status, (ok.body as { value: string }).value]).toEqual([
      201,
      expect.stringMatching(/^img:[0-9a-f]{64}$/),
    ]);
    for (const bad of [JPG_4X2, Buffer.from('not a picture'), png(1601, 10)])
      expect([(await add(d.id, bad)).status, code(await add(d.id, bad))]).toEqual([
        400,
        'IMAGE_INVALID',
      ]);
    expect((await add(d.id, picture, w.b.people.owner)).status).toBe(404);
  });

  it('is only this request’s: another request’s or firm’s picture is refused', async () => {
    const [one, two] = [await readyDraft(w, w.a, 'Fake one'), await readyDraft(w, w.a, 'Fake two')];
    const { value } = (await add(one.id, picture)).body as { value: string };
    expect([(await put(two.id, two.signer, value)).status]).toEqual([400]);
    expect((await put(one.id, one.signer, value)).status).toBe(200);
    expect((await put(one.id, one.signer, 'Fake words')).status).toBe(400);
    const shown = await content(one.id, value);
    expect([shown.status, shown.headers['content-type']]).toEqual([200, 'image/png']);
    expect(Buffer.compare(shown.body as Buffer, picture)).toBe(0);
    expect((await content(two.id, value)).status).toBe(404);
    expect((await content(one.id, value, w.b.people.owner)).status).toBe(404);
  });

  it('blocks the send without a picture, then prints it on what is signed and on the signed PDF', async () => {
    const d = await readyDraft(w, w.a, 'Fake letter with a seal');
    expect((await put(d.id, d.signer)).status).toBe(200);
    const refused = await send(d.id);
    expect([refused.status, code(refused)]).toEqual([409, 'NOT_READY']);
    const ready = await w.call('get', `${base}/${d.id}/readiness`, w.a.people.owner);
    const field = imageField(await w.call('get', `${base}/${d.id}`, w.a.people.owner));
    expect((ready.body as { problems: object[] }).problems).toEqual([
      expect.objectContaining({ code: 'IMAGE_MISSING', fieldId: field.id }),
    ]);

    const { value } = (await add(d.id, picture)).body as { value: string };
    expect((await put(d.id, d.signer, value)).status).toBe(200);
    const sent = await send(d.id);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const row = () =>
      w.inFirm(w.a.id, (tx) => tx.esignRequest.findUniqueOrThrow({ where: { id: d.id } }));
    expect(
      await pictures(await stored(d.id, `packet-${(await row()).originalSha256}.pdf`)),
    ).toEqual(['40x20']);

    const b = signerBrowser(w, w.a);
    await b.open(await linkToken(w, w.a, d.id, d.signer));
    const { versionId } = (await b.call('get', '/consent')).body as { versionId: string };
    await b.call('post', '/consent', { versionId, agree: true });
    const envelope = (await b.call('get', '/envelope')).body as { fields: { type: string }[] };
    expect(envelope.fields.map((f) => f.type)).toEqual(['SIGNATURE']);
    const signature = {
      printedName: 'Fake Client',
      method: 'TYPED',
      typedSignature: 'Fake Client',
    };
    await b.call('post', '/adopt', { signature });
    expect((await b.call('post', '/finish', { values: [] })).status).toBe(200);
    await expect.poll(async () => (await row()).finalSha256, { timeout: 20_000 }).not.toBeNull();
    // Printed once, and never its reference or name.
    const final = await stored(d.id, `final/${(await row()).finalSha256}.pdf`);
    expect(await pictures(final)).toEqual(['40x20']);
  });

  it('a correction and a template keep the picture, in their own folder', async () => {
    const owner = w.a.people.owner;
    const d = await readyDraft(w, w.a, 'Fake letter to copy', { upload: true });
    const { value } = (await add(d.id, picture)).body as { value: string };
    await put(d.id, d.signer, value);

    const save = (name: string, keepSenderValues: boolean) =>
      w.call('post', `${base}/${d.id}/save-as-template`, owner, { name, keepSenderValues });
    const use = async (saved: { body: unknown }) =>
      w.call('post', `/api/v1/esign/templates/${(saved.body as { id: string }).id}/use`, owner, {
        clientId: w.a.ids.client,
        engagementId: w.a.ids.engagement,
      });
    const saved = await save('Fake sealed letter', true);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const used = await use(saved);
    expect(used.status, JSON.stringify(used.body)).toBe(201);
    expect(imageField(used).value).toBe(value);
    expect((await content((used.body as { id: string }).id, value)).status).toBe(200);
    // Without the sender's values the picture is asked for again.
    expect(imageField(await use(await save('Fake unsealed letter', false))).value).toBeNull();

    expect((await send(d.id)).status).toBe(200);
    const fixed = await w.call('post', `${base}/${d.id}/correction`, owner, {
      reason: 'Fake typo',
    });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
    expect(imageField(fixed).value).toBe(value);
    const newId = (fixed.body as { id: string }).id;
    expect((await content(newId, value)).status).toBe(200);

    // The corrected request names this draft, so it stays: said plainly, never a server error.
    expect((fixed.body as EsignRequestDetail).allowedActions).not.toContain('DISCARD');
    const kept = await w.call('delete', `${base}/${newId}`, owner);
    expect([kept.status, code(kept)]).toEqual([409, 'REPLACEMENT_KEPT']);

    // A discarded draft takes its picture with it.
    const usedId = (used.body as { id: string }).id;
    expect((await w.call('delete', `${base}/${usedId}`, owner)).status).toBe(200);
    expect(
      await w.store.read(w.a.id, w.store.keyFor(w.a.id, usedId, `image-${value.slice(4)}.png`)),
    ).toBeNull();
  });
});
