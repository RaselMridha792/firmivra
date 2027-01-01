import {
  CreateEsignFolderBody,
  type EsignClient,
  type EsignFolder,
  type EsignFolderKind,
  type EsignRequestDetail,
  type EsignTemplateDetail,
  EsignTemplateId,
  ListEsignFoldersQuery,
  MoveToEsignFolderBody,
  RenameEsignFolderBody,
} from '@firmivra/types';
import { parseInput } from '@firmivra/types';
import { copy, fail, iso } from './esign-common';

// FS-R35: Firm Sign folders in mock mode (mirrors apps/api/src/esign/folders/folders.service.ts).
// One flat set per kind; a template goes in a TEMPLATE folder, a DRAFT in a DRAFT folder and a
// COMPLETED request in a SIGNED folder. Kept in sessionStorage so a reload keeps them.

const STORAGE_KEY = 'firmivra.mock.esign.folders';
type Stored = { folders: EsignFolder[]; templateFolders: Record<string, string> };
let state: Stored | undefined;

const load = (): Stored => {
  if (state) return state;
  state = { folders: [], templateFolders: {} };
  if (typeof window === 'undefined') return state;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw) as Stored;
  } catch {
    // A broken copy starts over.
  }
  return state;
};
const save = () => {
  if (typeof window === 'undefined' || !state) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
};

/** The template's folder, or null. */
export const templateFolderOf = (templateId: string): string | null =>
  load().templateFolders[templateId] ?? null;

export interface EsignFoldersContext {
  on: () => Promise<void>;
  /** The templates the caller can see (FIRM ones, their own, all for an Owner or Admin). */
  templates: () => EsignTemplateDetail[];
  /** Throws 403 or 409 when the caller may not change this template. */
  editableTemplate: (t: EsignTemplateDetail) => void;
  /** The requests the caller can see. */
  requests: () => EsignRequestDetail[];
  /** The store's copy of a request the caller may change (404 or 403 otherwise). */
  writableRequest: (requestId: string) => EsignRequestDetail;
  persistRequests: () => void;
}

const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const REQUEST_KIND: Partial<Record<EsignRequestDetail['status'], EsignFolderKind>> = {
  DRAFT: 'DRAFT',
  NEEDS_APPROVAL: 'DRAFT',
  COMPLETED: 'SIGNED',
};

export function esignFoldersMock(ctx: EsignFoldersContext): EsignClient['folders'] {
  const find = (folderId: string) => {
    const f = load().folders.find((x) => x.id === folderId);
    if (!f) throw notFound();
    return f;
  };
  const nameFree = (kind: EsignFolderKind, name: string, except?: string) => {
    const taken = load().folders.some(
      (f) => f.kind === kind && f.id !== except && f.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw fail(409, 'FOLDER_NAME_TAKEN', 'A folder with that name already exists');
  };
  const countOf = (f: EsignFolder) =>
    f.kind === 'TEMPLATE'
      ? ctx.templates().filter((t) => !t.archivedAt && templateFolderOf(t.id) === f.id).length
      : ctx.requests().filter((r) => r.folderId === f.id).length;
  const view = (f: EsignFolder): EsignFolder => copy({ ...f, itemCount: countOf(f) });
  const into = (folderId: string | null, kind: EsignFolderKind | undefined) => {
    if (folderId === null) return;
    const f = find(folderId);
    if (f.kind !== kind) {
      throw fail(409, 'FOLDER_KIND_MISMATCH', 'That folder holds something else');
    }
  };

  return {
    list: async (query) => {
      const { kind, q, sort, direction } = parseInput(ListEsignFoldersQuery, query);
      await ctx.on();
      const needle = q?.toLowerCase();
      const sign = direction === 'desc' ? -1 : 1;
      const items = load()
        .folders.filter((f) => f.kind === kind)
        .filter((f) => !needle || f.name.toLowerCase().includes(needle))
        .sort((a, b) =>
          sort === 'updated'
            ? sign * a.updatedAt.localeCompare(b.updatedAt)
            : sign * a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
        )
        .map(view);
      return { items };
    },
    create: async (body) => {
      const { name, kind } = parseInput(CreateEsignFolderBody, body);
      await ctx.on();
      nameFree(kind, name);
      const now = iso(Date.now());
      const f: EsignFolder = {
        id: crypto.randomUUID(),
        name,
        kind,
        itemCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      load().folders.push(f);
      save();
      return view(f);
    },
    rename: async (folderId, body) => {
      const { name } = parseInput(RenameEsignFolderBody, body);
      await ctx.on();
      const f = find(folderId);
      nameFree(f.kind, name, f.id);
      f.name = name;
      f.updatedAt = iso(Date.now());
      save();
      return view(f);
    },
    remove: async (folderId) => {
      await ctx.on();
      const f = find(folderId);
      const s = load();
      // Anything in it, seen by the caller or not, keeps it.
      const used =
        Object.values(s.templateFolders).includes(f.id) ||
        ctx.requests().some((r) => r.folderId === f.id);
      if (used) throw fail(409, 'FOLDER_NOT_EMPTY', 'Move what is in this folder out first');
      s.folders = s.folders.filter((x) => x.id !== f.id);
      save();
      return { ok: true as const };
    },
    moveTemplate: async (templateId, body) => {
      const tid = parseInput(EsignTemplateId, templateId);
      const { folderId } = parseInput(MoveToEsignFolderBody, body);
      await ctx.on();
      const t = ctx.templates().find((x) => x.id === tid);
      if (!t) throw notFound();
      ctx.editableTemplate(t);
      into(folderId, 'TEMPLATE');
      const s = load();
      if (folderId) s.templateFolders[t.id] = folderId;
      else delete s.templateFolders[t.id];
      save();
      return { ok: true as const };
    },
    moveRequest: async (requestId, body) => {
      const { folderId } = parseInput(MoveToEsignFolderBody, body);
      await ctx.on();
      const r = ctx.writableRequest(requestId);
      into(folderId, REQUEST_KIND[r.status]);
      r.folderId = folderId;
      ctx.persistRequests();
      return { ok: true as const };
    },
  };
}
