import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { lines, renderResourcePdf, winAnsi } from '../../src/advisory/resource-pdf.js';

describe('the words of an advisory PDF', () => {
  it('keeps the characters the font has, and the line breaks it was written with', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(winAnsi('• café costs €5™')).toBe('• café costs €5™');
    expect(winAnsi('ok ✅')).toBe('ok ?');
    expect(lines('First part.\r\n\r\n• one\n• two\n', font, 11, 300)).toEqual([
      'First part.',
      '',
      '• one',
      '• two',
    ]);
  });

  it('carries a word wider than the line over to the next, losing none of it', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const address = `https://example.test/${'plan/'.repeat(40)}`;
    const out = lines(`See ${address} first`, font, 11, 200);
    for (const line of out) expect(font.widthOfTextAtSize(line, 11)).toBeLessThanOrEqual(200);
    expect(out.join('').replace(/ /g, '')).toBe(`See${address}first`);
  });

  it('draws them all', async () => {
    const pdf = await renderResourcePdf({
      firmName: 'Sample Firm (fake)',
      title: 'Cash • Flow',
      category: 'Finance',
      summary: 'One.\n\n• Two €5',
      sentOn: '2027-01-02',
      disclaimer: 'Estimates, not guarantees.',
    });
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
