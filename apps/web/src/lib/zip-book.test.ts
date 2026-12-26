import { setZipBook, zipBook, zipCityCheck } from '@firmivra/types';
import { afterEach, describe, expect, it } from 'vitest';
import { loadZipBook } from './zip-book';

// Clients Review 3 R03 (city, Dec 26): the ZIP code list loads once, on demand; a failed load
// leaves the forms on the prefix check (no city question) and the next try loads it again.
describe('loadZipBook', () => {
  afterEach(() => setZipBook(undefined));

  it('fails without a list, then loads it on the next try', async () => {
    await expect(loadZipBook(() => Promise.reject(new Error('offline')))).rejects.toThrow(
      'offline',
    );
    expect(zipBook()).toBeUndefined();
    expect(zipCityCheck('30301', 'GA', 'Decatur')).toBeUndefined();

    await loadZipBook(() => Promise.resolve({ ZIP_DATA: 'GA:Atlanta=ndp' }));
    expect(zipBook()?.find('30301')).toEqual({ state: 'GA', city: 'Atlanta' });
    expect(zipCityCheck('30301', 'GA', 'Decatur')?.listedCity).toBe('Atlanta');
  });

  it('loads once: a second call reuses the first load', async () => {
    let calls = 0;
    const load = () => {
      calls += 1;
      return Promise.resolve({ ZIP_DATA: 'GA:Atlanta=ndp' });
    };
    await Promise.all([loadZipBook(load), loadZipBook(load)]);
    expect(calls).toBeLessThanOrEqual(1);
  });
});
