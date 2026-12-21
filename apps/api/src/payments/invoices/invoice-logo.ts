import type { Logger, Provider } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import { sniffLogoType } from '../../settings/logo-checks.js';
import {
  DOCUMENTS_CONFIG,
  type DocumentsConfig,
  loadDocumentsConfig,
} from '../../storage/config.js';
import { createS3Client, S3DocumentStorage } from '../../storage/document-storage.js';

/**
 * Client Portal Review 3 R10: the firm's logo on its invoice PDF. Reads one stored logo file by
 * its key (the firm's own `business_settings` key, never one from a request); null when the file
 * is gone. Its own token, so a test can hand in the bytes without replacing the documents store.
 */
export const INVOICE_LOGO_READER = Symbol('INVOICE_LOGO_READER');
export type InvoiceLogoReader = (key: string) => Promise<Uint8Array | null>;

/** The logo as the PDF can draw it: PNG or JPEG by their bytes; a WebP or anything else is none. */
export interface PdfLogo {
  type: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
}

export function pdfLogo(bytes: Uint8Array | null | undefined): PdfLogo | null {
  if (!bytes) return null;
  const type = sniffLogoType(bytes);
  return type === 'image/png' || type === 'image/jpeg' ? { type, bytes } : null;
}

/**
 * R10: the logos to try on a white page, in order: the firm's light-background logo, then its
 * main one. The PDF draws the first it can (PNG or JPEG), so a WebP light logo never hides a PNG
 * main logo (the lead's Dec 13 review).
 */
export async function pdfLogoKeys(
  tx: TxClient,
  businessId: string,
  entityId: string | null = null,
): Promise<string[]> {
  const identity = entityId
    ? await tx.businessEntity.findUnique({
        where: { businessId_id: { businessId, id: entityId } },
        select: { logoKey: true, logoLightKey: true },
      })
    : await tx.businessSettings.findUnique({
        where: { businessId },
        select: { logoKey: true, logoLightKey: true },
      });
  return [...new Set([identity?.logoLightKey, identity?.logoKey])].filter(
    (k): k is string => typeof k === 'string' && k.length > 0,
  );
}

/**
 * R10: the firm's stored logo for its PDF (the firm's and the portal's Download PDF). The logo is
 * never a reason the PDF fails: a file the store can't give back leaves the firm's name, and the
 * log names the firm and the error only.
 */
export async function readPdfLogo(
  read: InvoiceLogoReader,
  businessId: string,
  keys: readonly string[],
  logger: Logger,
): Promise<PdfLogo | null> {
  for (const key of keys) {
    if (!key.startsWith(`tenant/${businessId}/`)) continue;
    try {
      const logo = pdfLogo(await read(key));
      if (logo) return logo;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown';
      logger.warn(`Invoice PDF: logo not read for business ${businessId}: ${name}`);
    }
  }
  return null;
}

/** For InvoicesModule: the documents bucket, as LogoService reads it. */
export const INVOICE_LOGO_PROVIDERS: Provider[] = [
  { provide: DOCUMENTS_CONFIG, useFactory: () => loadDocumentsConfig() },
  {
    provide: INVOICE_LOGO_READER,
    inject: [DOCUMENTS_CONFIG],
    useFactory: (config: DocumentsConfig): InvoiceLogoReader => {
      const storage = new S3DocumentStorage(createS3Client(config), config.bucket);
      return (key) => storage.read(key);
    },
  },
];
