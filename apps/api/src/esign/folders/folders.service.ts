import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import type {
  CreateEsignFolderBody,
  EsignFolder,
  EsignFolderKind,
  EsignFolderList,
  ListEsignFoldersQuery,
} from '@firmivra/types';
import type { Database, EsignFolder as FolderRow, EsignRequestStatus, Prisma } from '@firmivra/db';
import { AuditService } from '../../audit/audit.service.js';
import { InjectDatabase } from '../requests/esign-prisma.js';
import { insensitive } from '../requests/prisma-esign.repository.js';
import {
  type EsignActor,
  esignRefusal,
  EsignRequestsService,
  seesAll,
} from '../requests/requests.service.js';
import { EsignTemplatesService, forbidden } from '../templates/templates.service.js';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const folderEntity = (id: string) => ({ type: 'esign_folder', id });

/** The folder kind a request's status goes in, or null when it goes in none. */
const kindOfRequest = (status: string): EsignFolderKind | null =>
  status === 'DRAFT' || status === 'NEEDS_APPROVAL'
    ? 'DRAFT'
    : status === 'COMPLETED'
      ? 'SIGNED'
      : null;

/**
 * FS-R35 (owner's Dec 20 approval on #71): Firm Sign's named folders, one flat set per kind
 * (TEMPLATE, DRAFT, SIGNED). Everyone in Firm Sign sees the firm's folders; everyone but a Viewer
 * creates, renames and deletes them (a folder holds no client data itself). Names are unique per
 * kind, ignoring case. A folder with anything in it is not deleted (409 FOLDER_NOT_EMPTY). Moving
 * a template needs the right to change it, moving a request the right to write it, and the folder
 * must be of its kind (409 FOLDER_KIND_MISMATCH). Every write is audited with ids only.
 */
@Injectable()
export class EsignFoldersService {
  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(EsignTemplatesService) private readonly templates: EsignTemplatesService,
    @Inject(EsignRequestsService) private readonly requests: EsignRequestsService,
    @Inject(AuditService) private readonly audit: Pick<AuditService, 'log'>,
  ) {}

  private db(businessId: string) {
    return this.database.forBusiness(businessId);
  }

  async list(
    businessId: string,
    actor: EsignActor,
    query: z.output<typeof ListEsignFoldersQuery>,
  ): Promise<EsignFolderList> {
    const rows = await this.db(businessId).esignFolder.findMany({
      where: { kind: query.kind, ...(query.q && { name: insensitive(query.q) }) },
      orderBy:
        query.sort === 'updated'
          ? [{ updatedAt: query.direction }, { id: query.direction }]
          : [{ name: query.direction }, { id: query.direction }],
    });
    // Case-insensitive A–Z (the database orders capitals first).
    if (query.sort === 'name') {
      const order = query.direction === 'asc' ? 1 : -1;
      rows.sort((a, b) => order * a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    }
    const counts = await this.counts(
      businessId,
      actor,
      query.kind,
      rows.map((r) => r.id),
    );
    return { items: rows.map((r) => toFolder(r, counts.get(r.id) ?? 0)) };
  }

  /** 409 FOLDER_NAME_TAKEN. */
  async create(
    businessId: string,
    actor: EsignActor,
    body: z.output<typeof CreateEsignFolderBody>,
  ): Promise<EsignFolder> {
    writer(actor);
    await this.nameFree(businessId, body.kind, body.name, null);
    const row = await this.db(businessId).esignFolder.create({
      data: { businessId, name: body.name, kind: body.kind },
    });
    await this.audit.log('esign.folder_created', folderEntity(row.id), { kind: row.kind });
    return toFolder(row, 0);
  }

  /** 404, 409 FOLDER_NAME_TAKEN. */
  async rename(businessId: string, actor: EsignActor, id: string, name: string) {
    writer(actor);
    const folder = await this.find(businessId, id);
    await this.nameFree(businessId, folder.kind, name, id);
    const row = await this.db(businessId).esignFolder.update({ where: { id }, data: { name } });
    await this.audit.log('esign.folder_renamed', folderEntity(id), {});
    const counts = await this.counts(businessId, actor, row.kind, [id]);
    return toFolder(row, counts.get(id) ?? 0);
  }

  /**
   * 404, 409 FOLDER_NOT_EMPTY (archived templates and every draft or signed request count, seen or
   * not, a draft waiting for approval too). A request sent before sending took it out of its
   * Drafts folder is taken out here.
   */
  async remove(businessId: string, actor: EsignActor, id: string): Promise<{ ok: true }> {
    writer(actor);
    const { kind } = await this.find(businessId, id);
    const db = this.db(businessId);
    const held = statusesIn(kind);
    const [templates, requests] = await Promise.all([
      db.esignTemplate.count({ where: { folderId: id } }),
      db.esignRequest.count({ where: { folderId: id, status: { in: held } } }),
    ]);
    if (templates + requests > 0) throw esignRefusal('FOLDER_NOT_EMPTY');
    await db.esignRequest.updateMany({
      where: { folderId: id, status: { notIn: held } },
      data: { folderId: null },
    });
    await db.esignFolder.delete({ where: { id } });
    await this.audit.log('esign.folder_deleted', folderEntity(id), {});
    return { ok: true };
  }

  /** 404/403/409 as changing the template; 404 for an unknown folder; 409 FOLDER_KIND_MISMATCH. */
  async moveTemplate(
    businessId: string,
    actor: EsignActor,
    templateId: string,
    folderId: string | null,
  ): Promise<{ ok: true }> {
    await this.templates.editable(businessId, actor, templateId);
    if (folderId) await this.ofKind(businessId, folderId, 'TEMPLATE');
    await this.db(businessId).esignTemplate.update({
      where: { id: templateId },
      data: { folderId },
    });
    await this.audit.log(
      'esign.template_moved',
      { type: 'esign_template', id: templateId },
      {
        folderId,
      },
    );
    return { ok: true };
  }

  /**
   * A DRAFT (also one waiting for approval) goes in a DRAFT folder and a COMPLETED request in a SIGNED one; any request can be
   * taken out (null). 404 as writing the request; 409 FOLDER_KIND_MISMATCH.
   */
  async moveRequest(
    businessId: string,
    actor: EsignActor,
    requestId: string,
    folderId: string | null,
  ): Promise<{ ok: true }> {
    const { record } = await this.requests.reach(businessId, actor, requestId, 'write');
    if (folderId) {
      const kind = kindOfRequest(record.status);
      if (!kind) throw esignRefusal('FOLDER_KIND_MISMATCH');
      await this.ofKind(businessId, folderId, kind);
    }
    await this.db(businessId).esignRequest.update({ where: { id: requestId }, data: { folderId } });
    await this.audit.log(
      'esign.request_moved',
      { type: 'esign_request', id: requestId },
      {
        folderId,
      },
    );
    return { ok: true };
  }

  private async find(businessId: string, id: string): Promise<FolderRow> {
    const row = await this.db(businessId).esignFolder.findFirst({ where: { id } });
    if (!row) throw notFound();
    return row;
  }

  private async ofKind(businessId: string, id: string, kind: EsignFolderKind) {
    const folder = await this.find(businessId, id);
    if (folder.kind !== kind) throw esignRefusal('FOLDER_KIND_MISMATCH');
    return folder;
  }

  private async nameFree(
    businessId: string,
    kind: EsignFolderKind,
    name: string,
    self: string | null,
  ) {
    const same = await this.db(businessId).esignFolder.findFirst({
      where: {
        kind,
        name: { equals: name, mode: 'insensitive' },
        ...(self && { id: { not: self } }),
      },
      select: { id: true },
    });
    if (same) throw esignRefusal('FOLDER_NAME_TAKEN');
  }

  /**
   * What each folder holds as the caller sees it: active templates they may see (FIRM ones and
   * their own; every one for Owner and Admin), and the drafts or signed requests they reach
   * (theirs as sender or the client's assigned member; every one for Owner and Admin).
   */
  private async counts(
    businessId: string,
    actor: EsignActor,
    kind: EsignFolderKind,
    ids: string[],
  ): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const db = this.db(businessId);
    const all = seesAll(actor);
    const grouped =
      kind === 'TEMPLATE'
        ? await db.esignTemplate.groupBy({
            by: ['folderId'],
            where: {
              folderId: { in: ids },
              archivedAt: null,
              ...(!all && { OR: [{ visibility: 'FIRM' }, { ownerUserId: actor.userId }] }),
            },
            _count: { _all: true },
          })
        : await db.esignRequest.groupBy({
            by: ['folderId'],
            where: {
              folderId: { in: ids },
              status: { in: statusesIn(kind) },
              ...(!all && {
                OR: [
                  { senderUserId: actor.userId },
                  { client: { assignedUserId: actor.userId } },
                ] satisfies Prisma.EsignRequestWhereInput[],
              }),
            },
            _count: { _all: true },
          });
    return new Map(grouped.map((g) => [g.folderId ?? '', g._count._all]));
  }
}

/** The requests a folder of this kind holds: a draft waiting for approval is still a draft. */
const statusesIn = (kind: EsignFolderKind): EsignRequestStatus[] =>
  kind === 'DRAFT' ? ['DRAFT', 'NEEDS_APPROVAL'] : ['COMPLETED'];

/** A Viewer changes nothing in Firm Sign. */
function writer(actor: EsignActor) {
  if (actor.role === 'VIEWER') throw forbidden();
}

function toFolder(r: FolderRow, itemCount: number): EsignFolder {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    itemCount,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
