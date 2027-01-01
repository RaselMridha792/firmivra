// End-to-end over the real database: FS-R35 Firm Sign folders (esign_folders, folder_id on
// templates and requests) through the real guards, row-level security and database rules. Only
// the file store and the email sender are in memory. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type EsignDbWorld, esignDbWorld, readyDraft } from './esign-db.js';

let w: EsignDbWorld;
const esign = '/api/v1/esign';
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
type Folder = { id: string; name: string; kind: string; itemCount: number };
const items = <T>(res: { body: unknown }) => (res.body as { items: T[] }).items;

beforeAll(async () => {
  w = await esignDbWorld('fs-r35-folders-db');
});
afterAll(async () => {
  await w?.close();
});

describe('FS-R35 Firm Sign folders on PostgreSQL', () => {
  it('creates, finds, sorts and renames folders; names are unique per kind', async () => {
    const owner = w.a.people.owner;
    const make = async (name: string, kind = 'TEMPLATE') =>
      w.call('post', `${esign}/folders`, owner, { name, kind });
    const tax = await make('Fake Tax Letters');
    expect(tax.status).toBe(201);
    expect(await make('alpha fake forms').then((r) => r.status)).toBe(201);
    // Same name, other case, same kind: refused. The same name for drafts is its own set.
    const dup = await make('fake tax letters');
    expect([dup.status, code(dup)]).toEqual([409, 'FOLDER_NAME_TAKEN']);
    expect(await make('Fake Tax Letters', 'DRAFT').then((r) => r.status)).toBe(201);

    const az = await w.call('get', `${esign}/folders?kind=TEMPLATE`, owner);
    expect(items<Folder>(az).map((f) => f.name)).toEqual(['alpha fake forms', 'Fake Tax Letters']);
    const za = await w.call('get', `${esign}/folders?kind=TEMPLATE&direction=desc`, owner);
    expect(items<Folder>(za).map((f) => f.name)).toEqual(['Fake Tax Letters', 'alpha fake forms']);
    const found = await w.call('get', `${esign}/folders?kind=TEMPLATE&q=tax`, owner);
    expect(items<Folder>(found).map((f) => f.name)).toEqual(['Fake Tax Letters']);

    const id = (tax.body as Folder).id;
    const renamed = await w.call('patch', `${esign}/folders/${id}`, owner, {
      name: 'Fake Engagement Letters',
    });
    expect([renamed.status, (renamed.body as Folder).name]).toEqual([
      200,
      'Fake Engagement Letters',
    ]);
    const taken = await w.call('patch', `${esign}/folders/${id}`, owner, {
      name: 'Alpha Fake Forms',
    });
    expect(code(taken)).toBe('FOLDER_NAME_TAKEN');
    // A blank name is a 400.
    expect((await make('   ')).status).toBe(400);
  });

  it('moves a template and a draft into folders of their kind, and lists by folder', async () => {
    const owner = w.a.people.owner;
    const folder = async (name: string, kind: string) =>
      ((await w.call('post', `${esign}/folders`, owner, { name, kind })).body as Folder).id;
    const templates = await folder('Fake Template Shelf', 'TEMPLATE');
    const drafts = await folder('Fake Draft Shelf', 'DRAFT');
    const signed = await folder('Fake Signed Shelf', 'SIGNED');

    const d = await readyDraft(w, w.a, 'Fake folder source', { upload: true });
    const saved = await w.call('post', `${esign}/requests/${d.id}/save-as-template`, owner, {
      name: 'Fake foldered template',
      visibility: 'FIRM',
    });
    const templateId = (saved.body as { id: string }).id;

    // The wrong kind of folder is refused for both.
    const wrongT = await w.call('put', `${esign}/templates/${templateId}/folder`, owner, {
      folderId: drafts,
    });
    expect([wrongT.status, code(wrongT)]).toEqual([409, 'FOLDER_KIND_MISMATCH']);
    const wrongR = await w.call('put', `${esign}/requests/${d.id}/folder`, owner, {
      folderId: signed,
    });
    expect([wrongR.status, code(wrongR)]).toEqual([409, 'FOLDER_KIND_MISMATCH']);

    expect(
      (
        await w.call('put', `${esign}/templates/${templateId}/folder`, owner, {
          folderId: templates,
        })
      ).status,
    ).toBe(200);
    expect(
      (await w.call('put', `${esign}/requests/${d.id}/folder`, owner, { folderId: drafts })).status,
    ).toBe(200);

    const inShelf = await w.call('get', `${esign}/templates?folderId=${templates}`, owner);
    const rows = items<{ id: string; folderId: string | null }>(inShelf);
    expect(rows.map((t) => t.id)).toEqual([templateId]);
    expect(rows[0]?.folderId).toBe(templates);
    const none = await w.call('get', `${esign}/templates?folderId=none`, owner);
    expect(items<{ id: string }>(none).map((t) => t.id)).not.toContain(templateId);

    const draftRows = await w.call('get', `${esign}/requests?folderId=${drafts}`, owner);
    expect(items<{ id: string }>(draftRows).map((r) => r.id)).toEqual([d.id]);
    const counted = await w.call('get', `${esign}/folders?kind=DRAFT`, owner);
    expect(items<Folder>(counted).find((f) => f.id === drafts)?.itemCount).toBe(1);

    // Sent, it is no draft any more: it leaves the folder, which can then be deleted. So can one
    // that still holds a request sent before sending did that.
    const sent = await w.call('post', `${esign}/requests/${d.id}/send`, owner, { confirm: true });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const folderOf = () =>
      w.inFirm(w.a.id, async (tx) => {
        const row = await tx.esignRequest.findUniqueOrThrow({ where: { id: d.id } });
        return row.folderId;
      });
    expect(await folderOf()).toBeNull();
    await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.update({ where: { id: d.id }, data: { folderId: drafts } }),
    );
    expect((await w.call('delete', `${esign}/folders/${drafts}`, owner)).status).toBe(200);
    expect(await folderOf()).toBeNull();

    // A folder with something in it is kept; once empty it goes.
    const busy = await w.call('delete', `${esign}/folders/${templates}`, owner);
    expect([busy.status, code(busy)]).toEqual([409, 'FOLDER_NOT_EMPTY']);
    await w.call('put', `${esign}/templates/${templateId}/folder`, owner, { folderId: null });
    expect((await w.call('delete', `${esign}/folders/${templates}`, owner)).status).toBe(200);

    // Each change is audited with ids only.
    const audits = await w.inFirm(w.a.id, (tx) =>
      tx.auditLog.findMany({
        where: {
          action: { in: ['esign.template_moved', 'esign.request_moved', 'esign.folder_deleted'] },
        },
      }),
    );
    expect(audits.map((a) => a.action).sort()).toEqual(
      expect.arrayContaining([
        'esign.folder_deleted',
        'esign.request_moved',
        'esign.template_moved',
      ]),
    );
  });

  it('a draft waiting for approval still counts in its folder and keeps it', async () => {
    const owner = w.a.people.owner;
    const made = await w.call('post', `${esign}/folders`, owner, {
      name: 'Fake Waiting Shelf',
      kind: 'DRAFT',
    });
    const shelf = (made.body as Folder).id;
    const d = await readyDraft(w, w.a, 'Fake waiting draft');
    await w.call('put', `${esign}/requests/${d.id}/folder`, owner, { folderId: shelf });
    await w.inFirm(w.a.id, (tx) =>
      tx.esignRequest.update({ where: { id: d.id }, data: { status: 'NEEDS_APPROVAL' } }),
    );
    const counted = await w.call('get', `${esign}/folders?kind=DRAFT`, owner);
    expect(items<Folder>(counted).find((f) => f.id === shelf)?.itemCount).toBe(1);
    const kept = await w.call('delete', `${esign}/folders/${shelf}`, owner);
    expect([kept.status, code(kept)]).toEqual([409, 'FOLDER_NOT_EMPTY']);
    // It is listed in its folder, and can go to another Drafts folder or out of it.
    const waiting = await w.call(
      'get',
      `${esign}/requests?status=NEEDS_APPROVAL&folderId=${shelf}`,
      owner,
    );
    expect(items<{ id: string }>(waiting).map((r) => r.id)).toEqual([d.id]);
    const second = await w.call('post', `${esign}/folders`, owner, {
      name: 'Fake Second Shelf',
      kind: 'DRAFT',
    });
    for (const folderId of [(second.body as Folder).id, null]) {
      const moved = await w.call('put', `${esign}/requests/${d.id}/folder`, owner, { folderId });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    }
    expect((await w.call('delete', `${esign}/folders/${shelf}`, owner)).status).toBe(200);
  });

  it('another firm neither sees nor changes a folder (tenant isolation)', async () => {
    const owner = w.a.people.owner;
    const other = w.b.people.owner;
    const made = await w.call('post', `${esign}/folders`, owner, {
      name: 'Fake Firm A Only',
      kind: 'SIGNED',
    });
    const id = (made.body as Folder).id;
    const bList = await w.call('get', `${esign}/folders?kind=SIGNED`, other);
    expect(items<Folder>(bList).map((f) => f.id)).not.toContain(id);
    expect((await w.call('patch', `${esign}/folders/${id}`, other, { name: 'Fake' })).status).toBe(
      404,
    );
    expect((await w.call('delete', `${esign}/folders/${id}`, other)).status).toBe(404);
    // B's own draft can't go into A's folder: to B it does not exist.
    const bDraft = await readyDraft(w, w.b, 'Fake firm B draft');
    const aDrafts = (
      (await w.call('post', `${esign}/folders`, owner, { name: 'Fake A Drafts', kind: 'DRAFT' }))
        .body as Folder
    ).id;
    expect(
      (await w.call('put', `${esign}/requests/${bDraft.id}/folder`, other, { folderId: aDrafts }))
        .status,
    ).toBe(404);
  });
});
