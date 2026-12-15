import type { Provider } from '@nestjs/common';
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
