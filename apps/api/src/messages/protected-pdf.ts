import { randomBytes } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';

/**
 * Review 3 F05 (Dec 13): one PDF locked for the new-message email. AES-256 (the library's
 * default, PDF 2.0 revision 6) with the password staff typed at the send as the user password, so
 * the client needs it to open the file; the owner password is random and thrown away. Throws when
 * the file is not a PDF it can read (an already locked one included): the caller then leaves that
 * file as a portal link. The password is never logged or kept.
 */
export async function protectPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.encrypt({
    userPassword: password,
    ownerPassword: randomBytes(32).toString('hex'),
    // The client's own document: once opened, they may print, copy, fill and read it aloud.
    permissions: {
      printing: 'highResolution',
      copying: true,
      annotating: true,
      fillingForms: true,
      contentAccessibility: true,
      modifying: false,
      documentAssembly: false,
    },
  });
  return doc.save({ useObjectStreams: false });
}
