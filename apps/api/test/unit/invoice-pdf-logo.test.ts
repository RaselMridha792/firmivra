// Client Portal Review 3 R10: the firm's logo on its invoice PDF. Only a PNG or a JPEG can be drawn
// in a PDF; anything else (a WebP, an SVG, a damaged or empty file) leaves the firm's name alone.
import { describe, expect, it } from 'vitest';
import { pdfLogo } from '../../src/payments/invoices/invoice-logo.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe('pdfLogo', () => {
  it('takes a PNG or a JPEG by its bytes', () => {
    expect(pdfLogo(PNG)).toEqual({ type: 'image/png', bytes: PNG });
    expect(pdfLogo(JPEG)).toEqual({ type: 'image/jpeg', bytes: JPEG });
  });

  it('leaves out a WebP, an SVG, an empty file and no file', () => {
    expect(pdfLogo(WEBP)).toBeNull();
    expect(pdfLogo(SVG)).toBeNull();
    expect(pdfLogo(new Uint8Array())).toBeNull();
    expect(pdfLogo(null)).toBeNull();
  });
});
