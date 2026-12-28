import { text } from '../clients/text.js';

/**
 * `text()` plus what the platform tables' `platform_text_ok` refuses that `text()` lets through:
 * the soft hyphen, U+034F, U+17B4, U+17B5 and the line and paragraph separators; and a value made
 * only of spaces, joiners, direction marks or variation selectors. Without it those would answer
 * 500. Shared by the website's public forms; not exported from the package.
 */
// Code points, not a regex character class: U+034F and the variation selectors combine.
const STORED_REFUSED = new Set([0x00ad, 0x034f, 0x17b4, 0x17b5, 0x2028, 0x2029]);
const BLANK = new Set([0x00a0, 0x1680, 0x202f, 0x205f, 0x2800, 0x3000]);
const blank = (c: number) =>
  BLANK.has(c) || (c >= 0x2000 && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f);
const codePoints = (v: string) => Array.from(v, (ch) => ch.codePointAt(0) ?? 0);
export const stored = (max: number, lines: 'one' | 'many', empty: string) =>
  text(max, lines, empty)
    .refine(
      (v) => !codePoints(v).some((c) => STORED_REFUSED.has(c)),
      'Remove the special characters',
    )
    .refine(
      (v) => Array.from(v).some((ch) => !/\s/u.test(ch) && !blank(ch.codePointAt(0) ?? 0)),
      empty,
    );
