import type { TxClient } from '@firmivra/db';
import { INVOICE_ERRORS } from '@firmivra/types';
import { conflict, notFound } from './invoice-view.js';

// IP-F03: a draft's tax rate, Assigned Staff, template and attachments, each checked against the
// firm's own records in its scope. A draft keeps a tax rate or template the firm archived since;
// a new choice must be live. Attachments are the client's documents the client can see (shared,
// clean, not trashed or archived), as the database's own rule on invoice_attachments requires.
// IP-F04: the tip only while Settings > Payments turned it on. Invoices Review 2 I-D01: the
// payment-before-due option is withdrawn; the request may still name it, and it is ignored.

export interface DraftExtras {
  taxRateId?: string | null;
  assignedUserId?: string | null;
  templateId?: string | null;
  documentIds?: string[];
  allowTip?: boolean;
}

interface Current {
  clientId: string;
  taxRateId: string | null;
  templateId: string | null;
  allowTip: boolean;
  /**
   * Invoices Review 3 R02: what the invoice already has stays when it is saved again, as its tax
   * rate and template do, so an edit of something else is never refused over a staff member who
   * left or a file archived since. Left out (a new invoice): everything named is checked.
   */
  assignedUserId?: string | null;
  attachedDocumentIds?: string[];
}

/**
 * 404 for a rate, member, template or file that isn't the firm's (or this client's) to use; 409
 * OPTION_NOT_ENABLED for a tip the firm hasn't turned on (a draft keeps one it already has).
 */
export async function checkDraftExtras(
  tx: TxClient,
  businessId: string,
  current: Current,
  body: DraftExtras,
): Promise<void> {
  if (body.allowTip === true && !current.allowTip) {
    const settings = await tx.paymentSettings.findUnique({
      where: { businessId },
      select: { tippingEnabled: true },
    });
    if (!settings?.tippingEnabled) {
      throw conflict('OPTION_NOT_ENABLED', INVOICE_ERRORS.OPTION_NOT_ENABLED);
    }
  }
  if (body.taxRateId && body.taxRateId !== current.taxRateId) {
    const rate = await tx.invoiceTaxRate.findFirst({
      where: { businessId, id: body.taxRateId, archivedAt: null },
      select: { id: true },
    });
    if (!rate) throw notFound();
  }
  if (body.assignedUserId && body.assignedUserId !== current.assignedUserId) {
    const member = await tx.membership.findFirst({
      where: { businessId, userId: body.assignedUserId, status: 'ACTIVE' },
      select: { userId: true },
    });
    if (!member) throw notFound();
  }
  if (body.templateId && body.templateId !== current.templateId) {
    const template = await tx.invoiceTemplate.findFirst({
      where: { businessId, id: body.templateId, archivedAt: null },
      select: { id: true },
    });
    if (!template) throw notFound();
  }
  const kept = new Set(current.attachedDocumentIds ?? []);
  const ids = (body.documentIds ?? []).filter((id) => !kept.has(id));
  if (ids.length > 0) {
    const docs = await tx.document.findMany({
      where: {
        businessId,
        clientId: current.clientId,
        id: { in: ids },
        trashedAt: null,
        archivedAt: null,
      },
      select: { id: true, direction: true, scanStatus: true },
    });
    if (docs.length !== ids.length) throw notFound();
    if (docs.some((d) => d.direction === 'INTERNAL' || d.scanStatus !== 'CLEAN')) {
      throw conflict('ATTACHMENT_NOT_SHAREABLE', INVOICE_ERRORS.ATTACHMENT_NOT_SHAREABLE);
    }
  }
}

/** The draft's attachments become `documentIds` (left out: kept as they are). */
export async function writeAttachments(
  tx: TxClient,
  businessId: string,
  invoiceId: string,
  documentIds: string[] | undefined,
  actorUserId: string,
): Promise<void> {
  if (documentIds === undefined) return;
  await tx.invoiceAttachment.deleteMany({
    where: { businessId, invoiceId, documentId: { notIn: documentIds } },
  });
  // Only the new ones are written: one already attached stays as it is.
  const attached = new Set(
    (
      await tx.invoiceAttachment.findMany({
        where: { businessId, invoiceId },
        select: { documentId: true },
      })
    ).map((a) => a.documentId),
  );
  await tx.invoiceAttachment.createMany({
    data: [...new Set(documentIds)]
      .filter((documentId) => !attached.has(documentId))
      .map((documentId) => ({
        businessId,
        invoiceId,
        documentId,
        addedByUserId: actorUserId,
      })),
    skipDuplicates: true,
  });
}

/**
 * Invoices Review 3 R03: the packages and plans (Services & Pricing) a draft's lines bill, by id,
 * with the name each line keeps. Any of the firm's own, whatever the client is assigned: active
 * and not archived, or one the invoice's lines already carry (a draft keeps a package the firm
 * archived since). 404 for any other id, another firm's included (the scope shows none of those).
 */
export async function linePackages(
  tx: TxClient,
  businessId: string,
  invoiceId: string,
  lines: readonly { packageId?: string | null | undefined }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(lines.map((l) => l.packageId).filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const [packages, kept] = await Promise.all([
    tx.servicePackage.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, name: true, status: true, archivedAt: true },
    }),
    tx.invoiceLine.findMany({
      where: { businessId, invoiceId, packageId: { in: ids } },
      select: { packageId: true, itemName: true },
    }),
  ]);
  const before = new Map(kept.map((l) => [l.packageId, l.itemName]));
  for (const id of ids) {
    const found = packages.find((p) => p.id === id);
    if (!found) throw notFound();
    const live = found.status === 'ACTIVE' && found.archivedAt === null;
    if (!live && !before.has(id)) throw notFound();
    names.set(id, before.get(id) ?? found.name);
  }
  return names;
}
