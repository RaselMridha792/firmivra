import { z } from 'zod';
import { SearchText, text } from '../clients/text.js';
import { EsignFolderKind } from '../db-enums.js';

// FS-R35 (owner's Dec 20 approval on #71): one flat set of named folders for Firm Sign's
// templates, drafts and signed files. No nesting. A template goes in a TEMPLATE folder, a DRAFT
// request in a DRAFT folder and a COMPLETED request in a SIGNED folder.

const DateTime = z.iso.datetime({ offset: true });

/** What each kind holds, in the words the screens use. */
export const ESIGN_FOLDER_KIND_LABELS: Record<EsignFolderKind, string> = {
  TEMPLATE: 'Templates',
  DRAFT: 'Drafts',
  SIGNED: 'Signed files',
};

export const EsignFolder = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: EsignFolderKind,
  /** What is in it now (templates: active ones; drafts and signed files: the caller's view). */
  itemCount: z.number().int().min(0),
  createdAt: DateTime,
  updatedAt: DateTime,
});
export type EsignFolder = z.infer<typeof EsignFolder>;

export const EsignFolderSort = z.enum(['name', 'updated']);
export type EsignFolderSort = z.infer<typeof EsignFolderSort>;
export const EsignSortDirection = z.enum(['asc', 'desc']);
export type EsignSortDirection = z.infer<typeof EsignSortDirection>;

/** GET /esign/folders?kind=&q=&sort=&direction=: A–Z by name unless asked otherwise. */
export const ListEsignFoldersQuery = z.strictObject({
  kind: EsignFolderKind,
  q: SearchText.optional(),
  sort: EsignFolderSort.default('name'),
  direction: EsignSortDirection.default('asc'),
});
export type ListEsignFoldersQuery = z.input<typeof ListEsignFoldersQuery>;

export const EsignFolderList = z.object({ items: z.array(EsignFolder) });
export type EsignFolderList = z.infer<typeof EsignFolderList>;

const FolderName = text(80, 'one', 'Enter a folder name');

/** POST /esign/folders. 409 FOLDER_NAME_TAKEN. */
export const CreateEsignFolderBody = z.strictObject({ name: FolderName, kind: EsignFolderKind });
export type CreateEsignFolderBody = z.input<typeof CreateEsignFolderBody>;

/** PATCH /esign/folders/{id}. 409 FOLDER_NAME_TAKEN. */
export const RenameEsignFolderBody = z.strictObject({ name: FolderName });
export type RenameEsignFolderBody = z.input<typeof RenameEsignFolderBody>;

/**
 * PUT /esign/templates/{id}/folder and /esign/requests/{id}/folder: null takes it out of its
 * folder. 409 FOLDER_KIND_MISMATCH when the folder holds another kind.
 */
export const MoveToEsignFolderBody = z.strictObject({ folderId: z.uuid().nullable() });
export type MoveToEsignFolderBody = z.input<typeof MoveToEsignFolderBody>;

/** A list's folder filter: one folder's id, or 'none' for what is in no folder. */
export const EsignFolderFilter = z.union([z.uuid(), z.literal('none')]);
export type EsignFolderFilter = z.infer<typeof EsignFolderFilter>;
