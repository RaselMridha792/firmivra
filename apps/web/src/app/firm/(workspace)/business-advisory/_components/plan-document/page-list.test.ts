import { describe, expect, it } from 'vitest';
import { pagesOf, pagesText } from './page-list';

describe('BP-08: the pages the logo is on', () => {
  it('reads single pages and ranges, in any order, once each', () => {
    expect(pagesOf('5-7, 1,3, 3')).toEqual([1, 3, 5, 6, 7]);
    expect(pagesOf('')).toEqual([]);
  });
  it('says so when it is not a list of pages', () => {
    for (const bad of ['one', '0', '3-1', '1-900', '1;2', '-2']) expect(pagesOf(bad)).toBeNull();
  });
  it('writes them back as they are typed', () => {
    expect(pagesText([1, 3, 5, 6, 7])).toBe('1, 3, 5-7');
    expect(pagesText([1, 2])).toBe('1, 2');
    expect(pagesOf(pagesText([2, 4, 5, 6]))).toEqual([2, 4, 5, 6]);
  });
});
