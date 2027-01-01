import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import {
  ESIGN_ERRORS,
  type EsignField,
  type EsignFieldImage,
  type EsignFieldImageBody,
  type EsignFieldType,
  EsignMergeKey,
  type EsignMergeValues,
  type EsignPutFieldsBody,
  type EsignReadiness,
  type EsignRequestDetail,
} from '@firmivra/types';
import { AuditService } from '../../audit/audit.service.js';
import {
  ESIGN_RULES,
  ESIGN_STORE,
  type EsignRules,
  type EsignStore,
  SIGNATURE_IMAGE_CHECK,
  type SignatureImageCheck,
} from '../engine/engine.types.js';
import { ESIGN_DIRECTORY, type EsignDirectory } from './esign-directory.js';
import {
  ESIGN_REPOSITORY,
  type EsignRepository,
  type EsignRequestParts,
  type EsignRequestRecord,
} from './esign.repository.js';
import { imageKey, imageOf, imagesOf, readImage } from './field-images.js';
import {
  type EsignActor,
  EsignRequestsService,
  invalid,
  savedOrRefused,
  seesAll,
} from './requests.service.js';

/**
 * The sender's field types that may take a merge value: the text-like ones. A checkbox, radio
 * button or dropdown has no free text to fill (the contract has no list of its own yet).
 */
const MERGE_FIELD_TYPES = new Set<EsignFieldType>([
  'TEXT',
  'PRINTED_NAME',
  'EMAIL',
  'PHONE',
  'ADDRESS',
]);
const entity = (id: string) => ({ type: 'esign_request', id });
type MergeRow = Record<EsignMergeKey, string | null>;

/** The day in the firm's time zone ("October 9, 2026"), as the mock and emails show dates. */
function today(timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: zone }).format(new Date());
  try {
    return format(timeZone);
  } catch {
    return format('UTC'); // an unknown zone name
  }
}

/**
 * A DRAFT's fields, its merge values and its readiness (R13 step 6, part 2a). Access is the
 * requests service's: 404 for what the caller may not see; fields are a write (DRAFTs only, never
 * an approver's), merge values and readiness are reads (an approver's too). The
 * audit log gets ids and counts only, never a field's value or label.
 */
@Injectable()
export class EsignPrepareService {
  constructor(
    @Inject(EsignRequestsService) private readonly requests: EsignRequestsService,
    @Inject(ESIGN_REPOSITORY) private readonly repo: EsignRepository,
    @Inject(ESIGN_DIRECTORY) private readonly directory: EsignDirectory,
    @Inject(ESIGN_RULES) private readonly rules: Pick<EsignRules, 'readiness'>,
    @Inject(AuditService) private readonly audit: Pick<AuditService, 'log'>,
    @Inject(ESIGN_STORE) private readonly store: Pick<EsignStore, 'keyFor' | 'read' | 'put'>,
    @Inject(SIGNATURE_IMAGE_CHECK) private readonly images: SignatureImageCheck,
  ) {}

  /**
   * FS-N07: a Preparer image field's picture, stored in this request's own folder. It is checked
   * as a signature image is (a real PNG, its size), whatever its name says; 400 IMAGE_INVALID.
   */
  async addImage(
    businessId: string,
    actor: EsignActor,
    id: string,
    body: z.output<typeof EsignFieldImageBody>,
  ): Promise<EsignFieldImage> {
    await this.requests.draft(businessId, actor, id);
    const png = new Uint8Array(Buffer.from(body.png, 'base64'));
    if (!this.images.check(png).ok) {
      const code = 'IMAGE_INVALID';
      throw new BadRequestException({ code, message: ESIGN_ERRORS[code] });
    }
    const sha256 = createHash('sha256').update(png).digest('hex');
    await this.store.put(
      businessId,
      imageKey(this.store, businessId, id, sha256),
      png,
      'image/png',
    );
    await this.audit.log('esign.field_image_added', entity(id), { sizeBytes: png.byteLength });
    return { value: `img:${sha256}` };
  }

  /** That picture, for the page the sender places it on. */
  async image(
    businessId: string,
    actor: EsignActor,
    id: string,
    sha256: string,
  ): Promise<Uint8Array> {
    await this.requests.reach(businessId, actor, id, 'read');
    const png = await readImage(this.store, businessId, id, sha256);
    if (!png) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return png;
  }

  /** The whole list. Kept ids stay; an unknown id, a non-signer or a page off the plan is 400. */
  async putFields(
    businessId: string,
    actor: EsignActor,
    id: string,
    body: z.output<typeof EsignPutFieldsBody>,
  ): Promise<EsignRequestDetail> {
    const record = await this.requests.draft(businessId, actor, id);
    const parts = await this.repo.parts(businessId, id);
    const known = new Set(parts.fields.map((f) => f.id));
    const signers = new Set(parts.recipients.filter((r) => r.kind === 'SIGNER').map((r) => r.id));
    const fields = body.fields.map((f, i): EsignField => {
      const refuse = (path: string, message: string) => invalid(`fields.${i}.${path}`, message);
      if (f.id !== undefined && !known.has(f.id)) {
        throw refuse('id', 'This field is not on the request');
      }
      if (f.recipientId !== null && !signers.has(f.recipientId)) {
        throw refuse('recipientId', 'Assign the field to one of the signers');
      }
      if (f.pageIndex >= parts.pagePlan.length) {
        throw refuse('pageIndex', 'This page is not in the packet');
      }
      if (f.mergeKey !== undefined && !MERGE_FIELD_TYPES.has(f.type)) {
        throw refuse('mergeKey', 'This type of field can’t take a merge field');
      }
      return {
        id: f.id ?? randomUUID(),
        recipientId: f.recipientId,
        type: f.type,
        pageIndex: f.pageIndex,
        x: f.x,
        y: f.y,
        w: f.w,
        h: f.h,
        required: f.required,
        label: f.label ?? null,
        mergeKey: f.mergeKey ?? null,
        options: f.options,
        groupKey: f.groupKey ?? null,
        value: f.value ?? null,
        filled: false,
      };
    });
    // A picture must be one added to this request: another request's or firm's is not in its folder.
    for (const sha of imagesOf(fields)) {
      if (await readImage(this.store, businessId, id, sha)) continue;
      const at = fields.findIndex((f) => imageOf(f) === sha);
      throw invalid(`fields.${at}.value`, 'Choose the image for this field again');
    }
    const saved = savedOrRefused(
      await this.repo.saveFields(businessId, id, fields, record.lastActivityAt),
    );
    const kept = new Set(fields.map((f) => f.id));
    await this.audit.log('esign.fields_updated', entity(id), {
      fieldCount: fields.length,
      fieldsRemoved: parts.fields.filter((f) => !kept.has(f.id)).length,
    });
    // FS-002: field layout edits are material draft edits too.
    await this.requests.recordEdit(businessId, actor, id, ['fields']);
    return this.requests.answer(businessId, saved);
  }

  async mergeValues(businessId: string, actor: EsignActor, id: string): Promise<EsignMergeValues> {
    const { record } = await this.requests.reach(businessId, actor, id, 'read');
    const { fields } = await this.repo.parts(businessId, id);
    return this.merge(businessId, actor, record, fields);
  }

  /** The rules' readiness check; Signing Settings' requireApproval adds APPROVER_MISSING. */
  async readiness(businessId: string, actor: EsignActor, id: string): Promise<EsignReadiness> {
    const { record } = await this.requests.reach(businessId, actor, id, 'read');
    return this.check(businessId, actor, record, await this.repo.parts(businessId, id));
  }

  /** The readiness of a request already reached and read. */
  async check(
    businessId: string,
    actor: EsignActor,
    record: EsignRequestRecord,
    parts: EsignRequestParts,
  ): Promise<EsignReadiness> {
    return (await this.forSend(businessId, actor, record, parts)).readiness;
  }

  /** The send route's check, with the fields as they go out: each merge field has its value. */
  async forSend(
    businessId: string,
    actor: EsignActor,
    record: EsignRequestRecord,
    parts: EsignRequestParts,
  ): Promise<{ readiness: EsignReadiness; fields: EsignField[] }> {
    const [merge, defaults, consentPublished] = await Promise.all([
      this.merge(businessId, actor, record, parts.fields),
      this.repo.defaults(businessId),
      this.repo.consentPublished(businessId),
    ]);
    // FS-N07: the geometry the signer will see, after each page's rotation.
    const pages = parts.pagePlan.map((p) => {
      const size = parts.documents.find((d) => d.id === p.documentId)?.pageSizes[p.page];
      const turned = p.rotation % 180 !== 0;
      return {
        width: turned ? (size?.height ?? 0) : (size?.width ?? 0),
        height: turned ? (size?.width ?? 0) : (size?.height ?? 0),
      };
    });
    const fields = parts.fields.map((f) =>
      f.mergeKey ? { ...f, value: merge.values[f.mergeKey] } : f,
    );
    const readiness = this.rules.readiness({
      documents: parts.documents,
      pages,
      clientId: record.clientId,
      engagementId: record.engagementId,
      recipients: parts.recipients.map((r) => ({ ...r, hasAccessCode: r.accessCodeHash !== null })),
      // R18 follow-up: readiness() counts a required sender field (no recipient; it has a value
      // or a merge key) as SIGNATURE_UNASSIGNED. The sender fills those, so they go in as optional.
      fields: parts.fields.map((f) => ({
        ...f,
        ...(!f.recipientId && { required: false }),
        imageMissing: f.type === 'PREPARER_IMAGE' && imageOf(f) === null,
        // A template may leave the sender's typed value out: it is filled in before sending.
        valueMissing:
          f.type !== 'PREPARER_IMAGE' && !f.recipientId && !f.mergeKey && !f.value?.trim(),
      })),
      missingMergeKeys: merge.missing,
      expiryDays: record.expiryDays,
      reminders: record.reminders,
      consentPublished,
      approvalRequired: defaults.requireApproval,
    });
    return { readiness, fields };
  }

  /**
   * The 17 values: the client's only while the caller may still see the client (Owner, Admin, or
   * the member it is assigned to), the sender's from the directory, the firm's from its profile.
   * `missing`: the keys the fields use that have no value.
   */
  private async merge(
    businessId: string,
    actor: EsignActor,
    record: EsignRequestRecord,
    fields: Pick<EsignField, 'mergeKey'>[],
  ): Promise<EsignMergeValues> {
    const [client, firm, staff] = await Promise.all([
      record.clientId ? this.directory.client(businessId, record.clientId) : null,
      this.directory.firm(businessId),
      this.directory.member(businessId, record.senderUserId),
    ]);
    const sees = client && (seesAll(actor) || client.assignedUserId === actor.userId);
    const c = sees ? await this.directory.clientContact(businessId, client.id) : null;
    const fullName = c && ([c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName);
    const business = c && (c.businessName ?? (c.accountType === 'BUSINESS' ? c.displayName : null));
    const values: MergeRow = {
      CLIENT_FIRST_NAME: c?.firstName ?? null,
      CLIENT_LAST_NAME: c?.lastName ?? null,
      CLIENT_FULL_NAME: fullName,
      CLIENT_EMAIL: c?.email ?? null,
      CLIENT_PHONE: c?.phone ?? null,
      CLIENT_ADDRESS: c?.address ?? null,
      BUSINESS_NAME: business,
      SPOUSE_NAME: c?.spouseName ?? null,
      STAFF_NAME: staff?.name ?? null,
      STAFF_TITLE: staff?.jobTitle ?? null,
      STAFF_EMAIL: staff?.email ?? null,
      STAFF_PHONE: staff?.phone ?? null,
      FIRM_NAME: firm.name,
      FIRM_ADDRESS: firm.address,
      FIRM_PHONE: firm.phone,
      FIRM_EMAIL: firm.email,
      CURRENT_DATE: today(firm.timeZone),
    };
    const used = new Set(fields.map((f) => f.mergeKey));
    const missing = EsignMergeKey.options.filter((k) => used.has(k) && !values[k]?.trim());
    return { values, missing };
  }
}
