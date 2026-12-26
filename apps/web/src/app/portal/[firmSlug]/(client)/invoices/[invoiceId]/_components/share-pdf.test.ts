import { describe, expect, it } from 'vitest';
import { canSharePdf } from './share-pdf';

const share = async () => undefined;

describe('Share PDF (Client Portal Review 3 R10)', () => {
  it('is offered only where the browser can share a PDF file', () => {
    const asked: (File | undefined)[] = [];
    const canShare = (data?: ShareData) => {
      asked.push(data?.files?.[0]);
      return true;
    };
    expect(canSharePdf({ share, canShare })).toBe(true);
    expect(asked[0]?.type).toBe('application/pdf');
    expect(canSharePdf({ share, canShare: () => false })).toBe(false);
  });

  it('is not offered where there is no sharing, or asking fails', () => {
    expect(canSharePdf({} as Navigator)).toBe(false);
    expect(
      canSharePdf({
        share,
        canShare: () => {
          throw new TypeError('no files');
        },
      }),
    ).toBe(false);
  });
});
