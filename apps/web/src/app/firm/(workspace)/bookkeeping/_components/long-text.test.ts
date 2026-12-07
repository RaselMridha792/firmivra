import { describe, expect, it } from 'vitest';
import { cutPoint } from './long-text-cut';

const sentence = (n: number) => `Fake sentence number ${n} about the books.`;

describe('cutPoint (Bookkeeping Review 3, long notes)', () => {
  it('keeps a short note whole', () => {
    expect(cutPoint('Fake: bank feed checked.')).toBeNull();
    expect(cutPoint([1, 2, 3, 4].map(sentence).join(' '))).toBeNull();
  });

  it('cuts a long note after four sentences', () => {
    const text = [1, 2, 3, 4, 5, 6, 7].map(sentence).join(' ');
    const cut = cutPoint(text)!;
    expect(text.slice(0, cut)).toBe([1, 2, 3, 4].map(sentence).join(' '));
  });

  it('cuts one long sentence on a word boundary near 420 characters', () => {
    const text = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
    const cut = cutPoint(text)!;
    expect(cut).toBeLessThanOrEqual(420);
    expect(text[cut]).toBe(' ');
  });

  it('does not fold for a few words more', () => {
    expect(cutPoint(`${[1, 2, 3, 4].map(sentence).join(' ')} And one more.`)).toBeNull();
  });
});
