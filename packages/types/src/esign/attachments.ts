import { z } from 'zod';
import { EsignContentType } from './schemas.js';

// The files signers added to ATTACHMENT fields, for the staff who may read the request. Only files
// of signers who have finished, and only once the virus scan found them clean.

export const EsignAttachmentId = z.uuid();

export const EsignAttachment = z.object({
  id: z.uuid(),
  recipientId: z.uuid(),
  recipientName: z.string(),
  /** The field's label, when the sender gave it one. */
  fieldLabel: z.string().nullable(),
  fileName: z.string(),
  contentType: EsignContentType,
  sizeBytes: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type EsignAttachment = z.infer<typeof EsignAttachment>;

/** GET /esign/requests/{id}/attachments. */
export const EsignAttachmentList = z.object({
  items: z.array(EsignAttachment),
  /** Files still waiting for the virus scan. */
  checking: z.number().int().min(0),
  /** Files that didn't pass it: never listed or downloaded. */
  blocked: z.number().int().min(0),
});
export type EsignAttachmentList = z.infer<typeof EsignAttachmentList>;
