// Tax Returns Review 3 F05 (Dec 13): the new-message email's protected PDFs. A PDF is locked with
// the sender's password (AES-256) and can't be opened without it; which files go locked and which
// stay portal links. No database.
import { PDFDocument } from '@cantoo/pdf-lib';
import { DocumentPassword, pickProtectedPdfs, resolveEmailChoices } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { protectPdf } from '../../src/messages/protected-pdf.js';

const PASSWORD = 'Fake-Pass-2026';

async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText('2025 Form 1040 (fake)');
  return doc.save();
}

describe('protectPdf', () => {
  it('locks the PDF: it opens only with the password', async () => {
    const locked = await protectPdf(await samplePdf(), PASSWORD);
    expect(Buffer.from(locked).toString('latin1')).toContain('/Encrypt');
    await expect(PDFDocument.load(locked)).rejects.toThrow();
    const opened = await PDFDocument.load(locked, { password: PASSWORD });
    expect(opened.getPageCount()).toBe(1);
    // The password itself is never written into the file.
    expect(Buffer.from(locked).toString('latin1')).not.toContain(PASSWORD);
  });

  it('refuses a file that is not a PDF (it then stays a portal link)', async () => {
    await expect(protectPdf(new TextEncoder().encode('not a pdf'), PASSWORD)).rejects.toThrow();
  });
});

describe('pickProtectedPdfs', () => {
  const file = (name: string, contentType: string, sizeBytes: number, scanStatus = 'CLEAN') => ({
    name,
    contentType,
    sizeBytes,
    scanStatus,
  });

  it('attaches clean PDFs within the limit and links the rest, with the reason', () => {
    const MB = 1024 * 1024;
    const picked = pickProtectedPdfs(
      [
        file('return.pdf', 'application/pdf', 4 * MB),
        file('w2.jpg', 'image/jpeg', 1 * MB),
        file('pending.pdf', 'application/pdf', 1 * MB, 'PENDING'),
        file('big.pdf', 'application/pdf', 7 * MB),
        file('small.pdf', 'APPLICATION/PDF', 5 * MB),
      ],
      10 * MB,
    );
    expect(picked.attach.map((f) => f.name)).toEqual(['return.pdf', 'small.pdf']);
    expect(picked.linked.map((l) => [l.file.name, l.reason])).toEqual([
      ['w2.jpg', 'NOT_PDF'],
      ['pending.pdf', 'NOT_SCANNED'],
      ['big.pdf', 'TOO_LARGE'],
    ]);
  });
});

describe('email choices', () => {
  const firm = {
    emailNotice: true,
    emailIncludesBody: false,
    emailIncludesDocuments: true,
    emailAttachesDocuments: false,
  };

  it('attaches only with the links: the send, else the saved choice, else the firm', () => {
    expect(resolveEmailChoices(firm, null).emailAttachesDocuments).toBe(false);
    expect(resolveEmailChoices(firm, { emailAttachesDocuments: true }).emailAttachesDocuments).toBe(
      true,
    );
    expect(
      resolveEmailChoices(firm, { emailAttachesDocuments: true }, { emailAttachesDocuments: false })
        .emailAttachesDocuments,
    ).toBe(false);
    expect(
      resolveEmailChoices(firm, null, {
        emailIncludesDocuments: false,
        emailAttachesDocuments: true,
      }),
    ).toMatchObject({ emailIncludesDocuments: false, emailAttachesDocuments: false });
  });

  it('takes a password of 8 to 64 characters without control characters', () => {
    expect(DocumentPassword.safeParse(PASSWORD).success).toBe(true);
    for (const bad of ['short', 'x'.repeat(65), 'tab\there1']) {
      expect(DocumentPassword.safeParse(bad).success).toBe(false);
    }
  });
});
