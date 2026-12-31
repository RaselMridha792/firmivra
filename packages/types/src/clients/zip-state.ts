// Clients Review 2 (G10, and P4-6 on the server): a ZIP code's first three digits name its state
// (USPS sectional centers). A static table, no lookup service and no ZIP data file. Clients Review
// 3 R03: a ZIP that doesn't match the state, or a prefix no US ZIP code has (00000 among them), is
// refused on Add, Edit and the server, kept apart from an invalid ZIP (the 5-digit or ZIP+4 rule). Military (AA, AE,
// AP) and territory prefixes are listed so they don't read as wrong. The web forms and the API
// share this one copy.
//
// Clients Review 3 R03 (city, the lead's answer of Dec 26): once a ZIP book is loaded (the GeoNames
// list in zip-data.ts, CC BY 4.0; the API loads it at start, the web when an address form opens),
// a ZIP must be in it and in the state typed, and a city that differs from the ZIP's listed place
// asks the user to confirm it (one ZIP can have several accepted city names). Military ZIPs keep
// the prefix check: the list has no state for them. Until the book is loaded (or if it fails to
// load) only the prefix check runs, and the server checks again on save.

/** [first prefix, last prefix, state or states]; ranges in order, both ends included. */
const RANGES: [number, number, string][] = [
  [5, 5, 'NY'],
  [6, 7, 'PR'],
  [8, 8, 'VI'],
  [9, 9, 'PR'],
  [10, 27, 'MA'],
  [28, 29, 'RI'],
  [30, 38, 'NH'],
  [39, 49, 'ME'],
  [50, 54, 'VT'],
  [55, 55, 'MA'],
  [56, 59, 'VT'],
  [60, 69, 'CT'],
  [70, 89, 'NJ'],
  [90, 99, 'AE'],
  [100, 149, 'NY'],
  [150, 196, 'PA'],
  [197, 199, 'DE'],
  [200, 200, 'DC'],
  [201, 201, 'VA'],
  [202, 205, 'DC'],
  [206, 219, 'MD'],
  [220, 246, 'VA'],
  [247, 268, 'WV'],
  [270, 289, 'NC'],
  [290, 299, 'SC'],
  [300, 319, 'GA'],
  [320, 339, 'FL'],
  [340, 340, 'AA'],
  [341, 349, 'FL'],
  [350, 369, 'AL'],
  [370, 385, 'TN'],
  [386, 397, 'MS'],
  [398, 399, 'GA'],
  [400, 427, 'KY'],
  [430, 459, 'OH'],
  [460, 479, 'IN'],
  [480, 499, 'MI'],
  [500, 528, 'IA'],
  [530, 549, 'WI'],
  [550, 567, 'MN'],
  [569, 569, 'DC'],
  [570, 577, 'SD'],
  [580, 588, 'ND'],
  [590, 599, 'MT'],
  [600, 629, 'IL'],
  [630, 658, 'MO'],
  [660, 679, 'KS'],
  [680, 693, 'NE'],
  [700, 714, 'LA'],
  [716, 729, 'AR'],
  [730, 732, 'OK'],
  [733, 733, 'TX'],
  [734, 749, 'OK'],
  [750, 799, 'TX'],
  [800, 816, 'CO'],
  [820, 831, 'WY'],
  [832, 838, 'ID'],
  [840, 847, 'UT'],
  [850, 865, 'AZ'],
  [870, 884, 'NM'],
  [885, 885, 'TX'],
  [889, 898, 'NV'],
  [900, 961, 'CA'],
  [962, 966, 'AP'],
  [967, 968, 'HI'],
  [969, 969, 'GU MP AS'],
  [970, 979, 'OR'],
  [980, 994, 'WA'],
  [995, 999, 'AK'],
];

/** The states a ZIP's prefix belongs to; null when the table doesn't know it. */
export function statesForZip(zip: string): string[] | null {
  const prefix = Number(zip.trim().slice(0, 3));
  if (!/^\d{3}/.test(zip.trim()) || Number.isNaN(prefix)) return null;
  const hit = RANGES.find(([from, to]) => prefix >= from && prefix <= to);
  return hit ? hit[2].split(' ') : null;
}

/** A ZIP's listed place: its state code and its place (city) name. */
export interface ZipPlace {
  state: string;
  city: string;
}

/** A ZIP, city and state list: the place listed for a ZIP's first five digits. */
export interface ZipBook {
  find(zip: string): ZipPlace | undefined;
  readonly size: number;
}

/** Reads zip-data.ts's format (see packages/types/scripts/zip-data.mjs) into a ZipBook. */
export function parseZipBook(data: string): ZipBook {
  const places = new Map<number, ZipPlace>();
  for (const line of data.split('\n')) {
    const state = line.slice(0, 2);
    if (line[2] !== ':') continue;
    for (const part of line.slice(3).split('|')) {
      const at = part.indexOf('=');
      if (at < 1) continue;
      const place = { state, city: part.slice(0, at) };
      let zip = 0;
      for (const step of part.slice(at + 1).split('.')) {
        zip += parseInt(step, 36);
        places.set(zip, place);
      }
    }
  }
  return {
    find: (zip) =>
      /^\d{5}/.test(zip.trim()) ? places.get(Number(zip.trim().slice(0, 5))) : undefined,
    size: places.size,
  };
}

let book: ZipBook | undefined;

/** Loads (or, with undefined, unloads) the ZIP book every check below uses. */
export function setZipBook(next: ZipBook | undefined): void {
  book = next;
}

/** The loaded ZIP book, if any. */
export const zipBook = (): ZipBook | undefined => book;

const MILITARY = ['AA', 'AE', 'AP'];

/** A problem with a US address's ZIP and state (R03: it blocks the save). */
export interface ZipStateWarning {
  /**
   * ZIP_STATE_MISMATCH: the ZIP belongs to another state; ZIP_UNVERIFIED: no ZIP has its prefix,
   * or (with the ZIP book) the ZIP isn't in the list.
   */
  code: 'ZIP_STATE_MISMATCH' | 'ZIP_UNVERIFIED';
  message: string;
}

/**
 * The warning for a ZIP and a state, or undefined: nothing until the ZIP has the 5-digit or ZIP+4
 * shape and a two-letter state is given.
 */
export function zipStateCheck(zip: string, state: string): ZipStateWarning | undefined {
  const z = zip.trim();
  const s = state.trim().toUpperCase();
  if (!/^\d{5}(-\d{4})?$/.test(z) || !/^[A-Z]{2}$/.test(s)) return undefined;
  const states = statesForZip(z);
  if (!states) {
    return {
      code: 'ZIP_UNVERIFIED',
      message: `We can't verify ZIP code ${z}: no US ZIP code starts with ${z.slice(0, 3)}. Check the ZIP code.`,
    };
  }
  if (book && !states.every((state) => MILITARY.includes(state))) {
    const place = book.find(z);
    if (!place) {
      return {
        code: 'ZIP_UNVERIFIED',
        message: `We can't find ZIP code ${z} in the US ZIP code list. Check the ZIP code.`,
      };
    }
    if (place.state === s) return undefined;
    // The same words as the prefix check, so the message doesn't change once the list loads.
    return {
      code: 'ZIP_STATE_MISMATCH',
      message: `ZIP code ${z} is usually in ${place.state}, not ${s}. Check the state and ZIP code.`,
    };
  }
  if (states.includes(s)) return undefined;
  return {
    code: 'ZIP_STATE_MISMATCH',
    message: `ZIP code ${z} is usually in ${states.join(' or ')}, not ${s}. Check the state and ZIP code.`,
  };
}

/** The form's note under the address while typing (zipStateCheck's message), or undefined. */
export function zipStateWarning(zip: string, state: string): string | undefined {
  return zipStateCheck(zip, state)?.message;
}

/** A city that differs from the place listed for the ZIP (R03: the user confirms it). */
export interface ZipCityWarning {
  code: 'ZIP_CITY_MISMATCH';
  /** The place listed for the ZIP, offered in place of the city typed. */
  listedCity: string;
  message: string;
}

/** A city name to compare: letters only, case and punctuation aside, St/Ft/Mt/Pt spelled out. */
export function cityKey(city: string): string {
  const words: Record<string, string> = {
    ST: 'SAINT',
    STE: 'SAINTE',
    FT: 'FORT',
    MT: 'MOUNT',
    PT: 'POINT',
  };
  return city
    .toUpperCase()
    .replace(/['.]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => words[word] ?? word)
    .join(' ');
}

/**
 * The warning when the city isn't the place the ZIP book lists for a valid ZIP and state, or
 * undefined (no book loaded, a military ZIP, a ZIP or state problem zipStateCheck names, a blank
 * city, or a match).
 */
export function zipCityCheck(zip: string, state: string, city: string): ZipCityWarning | undefined {
  const z = zip.trim();
  const c = city.trim();
  if (!book || !c || zipStateCheck(z, state)) return undefined;
  if (!/^\d{5}(-\d{4})?$/.test(z) || !/^[A-Z]{2}$/i.test(state.trim())) return undefined;
  const place = book.find(z);
  if (!place || cityKey(place.city) === cityKey(c)) return undefined;
  return {
    code: 'ZIP_CITY_MISMATCH',
    listedCity: place.city,
    message: `ZIP code ${z} is listed for ${place.city}, ${place.state}, not ${c}. Use ${place.city}, or confirm ${c} is right for this address.`,
  };
}
