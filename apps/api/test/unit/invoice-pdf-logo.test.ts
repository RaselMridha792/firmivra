// Client Portal Review 3 R10: the firm's logo on its invoice PDF. Only a PNG or a JPEG can be drawn
// in a PDF; anything else (a WebP, an SVG, a damaged or empty file) leaves the firm's name alone.
import type { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { pdfLogo, readPdfLogo } from '../../src/payments/invoices/invoice-logo.js';
import { pdfIssuerAddressLines } from '../../src/payments/invoices/invoice-pdf.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe('pdfIssuerAddressLines', () => {
  const identity = {
    legalName: 'Example Firm LLC',
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: 'US',
    logoUrl: null,
  };

  it('does not show a country by itself when an entity has no address', () => {
    expect(pdfIssuerAddressLines(identity)).toEqual([]);
    expect(pdfIssuerAddressLines(null)).toEqual([]);
  });

  it('shows the country after a real address', () => {
    expect(pdfIssuerAddressLines({ ...identity, addressLine1: '42 Market Street' })).toEqual([
      '42 Market Street',
      'US',
    ]);
  });
});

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

// The lead's Dec 13 review: the light logo first, then the main one, using the first the PDF can draw.
describe('readPdfLogo', () => {
  const firm = '00000000-0000-4000-8000-0000000000f1';
  const light = `tenant/${firm}/branding/light.webp`;
  const main = `tenant/${firm}/branding/main.png`;
  const logger = { warn: vi.fn() } as unknown as Logger;

  it('passes over a WebP light logo to a PNG main logo', async () => {
    const files: Record<string, Uint8Array> = { [light]: WEBP, [main]: PNG };
    const read = vi.fn((key: string) => Promise.resolve(files[key] ?? null));
    expect(await readPdfLogo(read, firm, [light, main], logger)).toEqual({
      type: 'image/png',
      bytes: PNG,
    });
    expect(read.mock.calls.map(([k]) => k)).toEqual([light, main]);
  });

  it('takes the light logo when the PDF can draw it, without reading the main one', async () => {
    const read = vi.fn(() => Promise.resolve(JPEG));
    expect((await readPdfLogo(read, firm, [light, main], logger))?.type).toBe('image/jpeg');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('goes on after a file the store cannot give back, and ignores another firm’s key', async () => {
    const other = 'tenant/00000000-0000-4000-8000-0000000000f2/branding/x.png';
    const read = vi.fn((key: string) =>
      key === light ? Promise.reject(new Error('gone')) : Promise.resolve(PNG),
    );
    expect((await readPdfLogo(read, firm, [other, light, main], logger))?.type).toBe('image/png');
    expect(read.mock.calls.map(([k]) => k)).toEqual([light, main]);
    expect(await readPdfLogo(read, firm, [], logger)).toBeNull();
  });
});
