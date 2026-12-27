import { AgreementMarkdown } from '@firmivra/types';
import { describe, expect, it, vi } from 'vitest';
import { paragraphsOf, type PrintedText } from './pdf-text';

vi.mock('./open-pdf', () => ({ startPdf: vi.fn() }));

/** One printed line of 10-point text, ending at `end`. */
const line = (str: string, y: number, end = 500): PrintedText => ({
  str,
  x: 72,
  y,
  width: end - 72,
  height: 10,
});

describe('paragraphsOf', () => {
  it('joins wrapped lines, and parts at a larger space, a short line and each item', () => {
    expect(
      paragraphsOf([
        [
          line('Payroll Terms', 700, 150),
          line('The firm runs payroll for the client and', 680),
          line('files the returns named below.', 668, 480),
          line('1. Hours are due every', 656),
          line('Tuesday.', 644, 120),
          line('2. Fees are due on receipt.', 632, 490),
          line('• Keep each pay stub.', 620, 490),
          line('A last paragraph after a larger space.', 590),
        ],
      ]).split('\n\n'),
    ).toEqual([
      'Payroll Terms',
      'The firm runs payroll for the client and files the returns named below.',
      '1. Hours are due every Tuesday.',
      '2. Fees are due on receipt.',
      '- Keep each pay stub.',
      'A last paragraph after a larger space.',
    ]);
  });

  it('continues a sentence over a page end, and starts anew after a full stop', () => {
    expect(paragraphsOf([[line('The client agrees to', 80)], [line('pay on time.', 700)]])).toBe(
      'The client agrees to pay on time.',
    );
    expect(paragraphsOf([[line('It ends here.', 80)], [line('Next page.', 700)]])).toBe(
      'It ends here.\n\nNext page.',
    );
  });

  it('puts one line together from its pieces, with a space where one is printed', () => {
    const piece = (str: string, x: number, width: number) => ({
      str,
      x,
      y: 700,
      width,
      height: 10,
    });
    expect(
      paragraphsOf([[piece('Ser', 72, 15), piece('vice', 87, 20), piece('fee', 112, 15)]]),
    ).toBe('Service fee');
  });

  it('gives nothing for a scan, and only characters an agreement takes', () => {
    expect(paragraphsOf([[], []])).toBe('');
    const text = paragraphsOf([[line('Fees\u0000 are\u202E due', 700)]]);
    expect(text).toBe('Fees are due');
    expect(AgreementMarkdown.safeParse(text).success).toBe(true);
  });
});
