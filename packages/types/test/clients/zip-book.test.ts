import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cityKey,
  clientFormIssues,
  parseZipBook,
  setZipBook,
  zipBook,
  zipCityCheck,
  zipStateCheck,
} from '../../src/index.js';
import { ZIP_DATA } from '../../src/clients/zip-data.js';

// Clients Review 3 R03 (city, the lead's answer of Dec 26): the bundled ZIP, city and state list
// (GeoNames, CC BY 4.0). A ZIP must be in it and in the state; a different city asks to confirm.
// Synthetic street addresses only; the ZIPs and cities are public postal data.
describe('parseZipBook', () => {
  it('reads the compact format, ascending ZIPs as base-36 steps', () => {
    const book = parseZipBook('GA:Atlanta=ndp.1|Duluth=nby\nNY:Holtsville=dx');
    expect(book.size).toBe(4);
    expect(book.find('30301')).toEqual({ state: 'GA', city: 'Atlanta' });
    expect(book.find('30302')).toEqual({ state: 'GA', city: 'Atlanta' });
    expect(book.find('30238')).toEqual({ state: 'GA', city: 'Duluth' });
    expect(book.find('00501-1234')).toEqual({ state: 'NY', city: 'Holtsville' });
    expect(book.find('30303')).toBeUndefined();
    expect(book.find('abc')).toBeUndefined();
  });

  it('holds the bundled list: about 41,000 ZIPs, leading zeros and territories included', () => {
    const book = parseZipBook(ZIP_DATA);
    expect(book.size).toBeGreaterThan(41_000);
    expect(book.find('00501')).toEqual({ state: 'NY', city: 'Holtsville' });
    expect(book.find('00601')).toEqual({ state: 'PR', city: 'Adjuntas' });
    expect(book.find('30301')).toEqual({ state: 'GA', city: 'Atlanta' });
    expect(book.find('99501')?.state).toBe('AK');
  });
});

describe('cityKey', () => {
  it('ignores case and punctuation and spells out St, Ft, Mt and Pt', () => {
    expect(cityKey('St. Louis')).toBe(cityKey('Saint Louis'));
    expect(cityKey('ft collins')).toBe(cityKey('Fort Collins'));
    expect(cityKey('Mt. Zion')).toBe(cityKey('Mount Zion'));
    expect(cityKey("Coeur d'Alene")).toBe(cityKey('Coeur dAlene'));
    expect(cityKey('Winston-Salem')).toBe(cityKey('Winston Salem'));
    expect(cityKey('Atlanta')).not.toBe(cityKey('Decatur'));
  });
});

describe('with the ZIP book loaded', () => {
  beforeAll(() => setZipBook(parseZipBook(ZIP_DATA)));
  afterAll(() => setZipBook(undefined));

  it('refuses a ZIP that is not in the list, even with a known prefix', () => {
    expect(zipBook()).toBeDefined();
    expect(zipStateCheck('30399', 'GA')).toEqual({
      code: 'ZIP_UNVERIFIED',
      message: "We can't find ZIP code 30399 in the US ZIP code list. Check the ZIP code.",
    });
    // A prefix no US ZIP has keeps its own words.
    expect(zipStateCheck('00000', 'GA')?.message).toBe(
      "We can't verify ZIP code 00000: no US ZIP code starts with 000. Check the ZIP code.",
    );
  });

  it("names the ZIP's state when the state is another, in the prefix check's words", () => {
    expect(zipStateCheck('10001', 'GA')).toEqual({
      code: 'ZIP_STATE_MISMATCH',
      message: 'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
    });
    // A prefix shared by states (Guam, the Northern Mariana Islands, American Samoa): the list's.
    expect(zipStateCheck('96910', 'AS')?.message).toBe(
      'ZIP code 96910 is usually in GU, not AS. Check the state and ZIP code.',
    );
  });

  it('takes a listed ZIP with its leading zeros or ZIP+4', () => {
    expect(zipStateCheck('30301', 'GA')).toBeUndefined();
    expect(zipStateCheck('30301-1234', 'ga')).toBeUndefined();
    expect(zipStateCheck('00501', 'NY')).toBeUndefined();
    expect(zipStateCheck('01001', 'MA')).toBeUndefined();
  });

  it('keeps the prefix check for military ZIPs, which the list has no state for', () => {
    expect(zipStateCheck('09001', 'AE')).toBeUndefined();
    expect(zipStateCheck('96201', 'AP')).toBeUndefined();
    expect(zipStateCheck('09001', 'GA')?.code).toBe('ZIP_STATE_MISMATCH');
    expect(zipCityCheck('09001', 'AE', 'APO')).toBeUndefined();
  });

  it("asks to confirm a city other than the ZIP's listed place", () => {
    expect(zipCityCheck('30301', 'GA', 'Decatur')).toEqual({
      code: 'ZIP_CITY_MISMATCH',
      listedCity: 'Atlanta',
      message:
        'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.',
    });
  });

  it('says nothing for a match, its spelling variants, or a ZIP or state problem', () => {
    expect(zipCityCheck('30301', 'GA', 'atlanta')).toBeUndefined();
    expect(zipCityCheck('30301-1234', 'GA', ' Atlanta ')).toBeUndefined();
    expect(zipCityCheck('63101', 'MO', 'St. Louis')).toBeUndefined();
    expect(zipCityCheck('80521', 'CO', 'Ft Collins')).toBeUndefined();
    expect(zipCityCheck('10001', 'GA', 'Atlanta')).toBeUndefined();
    expect(zipCityCheck('30301', '', 'Decatur')).toBeUndefined();
    expect(zipCityCheck('30301', 'GA', '')).toBeUndefined();
    expect(zipCityCheck('3030', 'GA', 'Decatur')).toBeUndefined();
  });

  describe('clientFormIssues (Add, Edit and its unsaved-changes Save)', () => {
    const form = (city: string, postalCode: string, confirmCity?: boolean) =>
      clientFormIssues({
        accountType: 'INDIVIDUAL',
        email: 'zip@example.test',
        phone: '(404) 555-0100',
        profile: {
          address: { line1: '1 Fake St', city, state: 'GA', postalCode, confirmCity },
        },
      });

    it('asks for the city on the city field until it is confirmed', () => {
      expect(form('Decatur', '30301')).toEqual([
        {
          path: ['profile', 'address', 'city'],
          message:
            'ZIP code 30301 is listed for Atlanta, GA, not Decatur. Use Atlanta, or confirm Decatur is right for this address.',
        },
      ]);
      expect(form('Decatur', '30301', true)).toEqual([]);
      expect(form('Atlanta', '30301')).toEqual([]);
    });

    it('names a ZIP problem on the ZIP field and leaves the city alone', () => {
      expect(form('Decatur', '30399')).toEqual([
        {
          path: ['profile', 'address', 'postalCode'],
          message: "We can't find ZIP code 30399 in the US ZIP code list. Check the ZIP code.",
        },
      ]);
    });
  });
});

describe('without the ZIP book (the web before it loads, or when it fails to)', () => {
  it('falls back to the prefix check and checks no city', () => {
    expect(zipBook()).toBeUndefined();
    expect(zipStateCheck('30399', 'GA')).toBeUndefined();
    expect(zipCityCheck('30301', 'GA', 'Decatur')).toBeUndefined();
  });
});
