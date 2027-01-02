import type { TxClient } from '@firmivra/db';
import type {
  EsignReminders,
  EsignRouting,
  EsignTemplateField,
  EsignTemplateRole,
  EsignTemplateVisibility,
} from '@firmivra/types';
import type { PageSize } from '../engine/engine.types.js';
import type { Replacement } from '../lifecycle/lifecycle.repository.js';
import type { EsignRequestRecord } from '../requests/esign.repository.js';

// Firm Sign's templates storage (R13). Like the other esign ports, every method takes the firm
// (`businessId`, from the tenant context) first, and the Prisma implementation (with r0_esign:
// esign_templates and esign_template_versions) uses only forBusiness(businessId), never the owner
// client. A template holds nothing of one client: its versions keep the packet, the roles, the
// fields and the settings (SaveEsignTemplateBody). Versions are insert-only. Until r0_esign the API
// has notMigrated() and tests use InMemoryTemplateRepository (test/unit/esign-fakes.ts).

/** An esign_templates row. `version` is the newest one: the one `use` copies. */
export interface EsignTemplateRecord {
  id: string;
  name: string;
  description: string | null;
  visibility: EsignTemplateVisibility;
  ownerUserId: string;
  version: number;
  createdAt: Date;
  /**
   * The optimistic lock: every write moves it strictly forward (GREATEST(now(), old + 1 ms), as
   * the requests' lastActivityAt), and a write with an older `readAt` is refused.
   */
  updatedAt: Date;
  archivedAt: Date | null;
  /** FS-R35: its TEMPLATE folder (unset in the in-memory test store). */
  folderId?: string | null;
}

/** What a version holds: what using the template copies. */
export interface EsignTemplateContent {
  /**
   * The packet (the request's pages in order, each already turned), a CLEAN PDF in the template's
   * own folder: tenant/<businessId>/esign/<templateId>/template-<sha256>.pdf.
   */
  s3Key: string;
  sha256: string;
  sizeBytes: number;
  pageSizes: PageSize[];
  roles: EsignTemplateRole[];
  fields: EsignTemplateField[];
  routing: EsignRouting;
  expiryDays: number;
  reminders: EsignReminders;
  expiryWarningDays: number;
  emailSubject: string | null;
  emailMessage: string | null;
}

/** An esign_template_versions row. */
export interface EsignTemplateVersionRecord extends EsignTemplateContent {
  version: number;
  savedAt: Date;
  savedByUserId: string;
  /** What changed, in the saver's words. */
  note: string | null;
}

/** What the list asks for. */
export interface EsignTemplateFilter {
  /** Null: every template of the firm (Owner, Admin). A member's id: FIRM ones and their own. */
  visibleTo: string | null;
  /** Only archived ones, or only active ones. */
  archived: boolean;
  /** Case-insensitive substring of the name (Prisma: ILIKE with %, _ and \ escaped). */
  search?: string;
  /** FS-R35: in this folder, or (null) in none. */
  folderId?: string | null;
}

/** A list row: the template and its newest version. */
export interface EsignListedTemplate {
  template: EsignTemplateRecord;
  current: EsignTemplateVersionRecord;
}

/** What PATCH may change. */
export type EsignTemplatePatch = Partial<
  Pick<EsignTemplateRecord, 'name' | 'description' | 'visibility'>
>;

/** A new template: the repository sets version 1, the dates and archivedAt null. */
export type NewEsignTemplate = Pick<
  EsignTemplateRecord,
  'id' | 'name' | 'description' | 'visibility' | 'ownerUserId'
>;

/** A DRAFT made from a template, with its own ids throughout (its file already in the store). */
export type EsignTemplateDraft = Replacement;

export interface EsignTemplateRepository {
  /** The matching templates with their newest version, by updatedAt descending. */
  list(businessId: string, filter: EsignTemplateFilter): Promise<EsignListedTemplate[]>;
  /** Null when the firm has no such template (another firm's id included). */
  find(businessId: string, id: string): Promise<EsignTemplateRecord | null>;
  /** One version of the firm's template; null when there is none. */
  version(
    businessId: string,
    id: string,
    version: number,
  ): Promise<EsignTemplateVersionRecord | null>;
  // The writes below lock the template row (FOR UPDATE) and apply only while it is not archived
  // and its updatedAt is still `readAt`; otherwise they answer null and write nothing. Each
  // answers the template as written.
  /**
   * NAME_TAKEN (nothing written) when another active template of the firm has the name, compared
   * case-insensitively (a unique index on business_id, lower(name) where archived_at is null).
   */
  update(
    businessId: string,
    id: string,
    patch: EsignTemplatePatch,
    readAt: Date,
  ): Promise<EsignTemplateRecord | 'NAME_TAKEN' | null>;
  /** archivedAt = now: it can't be used or changed again; requests made from it keep their copy. */
  archive(businessId: string, id: string, readAt: Date): Promise<EsignTemplateRecord | null>;
  /**
   * Inserts the template and its version 1 (saved by its owner, with `note`), in one transaction;
   * NAME_TAKEN (nothing written) as `update`.
   */
  create(
    businessId: string,
    template: NewEsignTemplate,
    first: EsignTemplateContent & { note: string | null },
  ): Promise<EsignTemplateRecord | 'NAME_TAKEN'>;
  /**
   * `use`: inserts the DRAFT (its `template` set) with its document, page plan, recipients, fields
   * and CREATED event, in one transaction, and answers it as written. The template never changes.
   * `also` runs in the same transaction (Templates M09); when it fails, no DRAFT is left.
   */
  createDraft(
    businessId: string,
    draft: EsignTemplateDraft,
    also?: (tx: TxClient) => Promise<void>,
  ): Promise<EsignRequestRecord>;
  /** Every version of the firm's template, newest first; empty for another firm's. */
  versions(businessId: string, id: string): Promise<EsignTemplateVersionRecord[]>;
  /**
   * Inserts the next version (the newest + 1, saved now by `savedByUserId`) and makes it the
   * newest, under the template's lock as `update`; versions are never changed or deleted.
   */
  addVersion(
    businessId: string,
    id: string,
    version: EsignTemplateContent & { note: string | null; savedByUserId: string },
    readAt: Date,
  ): Promise<EsignTemplateRecord | null>;
}

export const TEMPLATE_REPOSITORY = Symbol('ESIGN_TEMPLATE_REPOSITORY');
