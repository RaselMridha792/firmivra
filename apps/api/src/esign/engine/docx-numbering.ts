import { bulletMark } from './docx-marks.js';

// Firm Sign Word files (FS-C04): the number Word shows before each list paragraph ("1.", "(a)",
// "2.1"). Clauses refer to those numbers, so they are worked out as Word does, from
// word/numbering.xml, and written into the paragraph for the Word reader to pass on: the reader
// itself keeps only "ordered" and the level, not which list a paragraph belongs to.

const OPEN = '\uE000';
const CLOSE = '\uE001';
/** The number a list paragraph's marker text carries, or null for ordinary text. */
export const labelIn = (text: string): string | null =>
  text.startsWith(OPEN) && text.endsWith(CLOSE) ? text.slice(1, -1) : null;

interface Level {
  start: number;
  format: string;
  text: string;
  /** A bullet that is a check box or mark, which is drawn as one. */
  mark: string | null;
  /** Every number in the label is a plain one, also of the levels above. */
  legal: boolean;
  /** Starts again after a higher level (Word's default). */
  restarts: boolean;
  style: string | null;
}
type Levels = Map<number, Level>;
interface List {
  /** Lists over the same definition count on together. */
  counter: string;
  levels: Levels;
  /** Levels this list starts again at, the first time it is used. */
  startsAt: Map<number, number>;
}
interface ParagraphStyle {
  list: string | null;
  level: number | null;
  basedOn: string | null;
}

const val = (xml: string, tag: string): string | null =>
  new RegExp(`<w:${tag}\\b[^>]*\\bw:val="([^"]*)"`).exec(xml)?.[1] ?? null;
const attr = (tag: string, name: string): string | null =>
  new RegExp(`\\bw:${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const whole = (s: string | null, or: number) => {
  const n = Number(s ?? NaN);
  return Number.isInteger(n) && n >= 0 ? n : or;
};
const on = (xml: string, tag: string) => {
  const m = new RegExp(`<w:${tag}\\b[^>]*>`).exec(xml)?.[0];
  return !!m && !/w:val="(?:0|false|off)"/.test(m);
};
const elements = (xml: string, tag: string) =>
  [
    ...xml.matchAll(new RegExp(`<w:${tag}(?=[\\s/>])(?:[^>]*/>|[^>]*>[\\s\\S]*?</w:${tag}>)`, 'g')),
  ].map((m) => m[0]);
const unescaped = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const escaped = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A Word list has nine levels, 0 to 8. */
const LAST_LEVEL = 8;

function levelsIn(xml: string): Levels {
  return new Map(
    elements(xml, 'lvl').flatMap((l) => {
      const index = whole(attr(l, 'ilvl'), 0);
      if (index > LAST_LEVEL) return [];
      return [
        [
          index,
          {
            start: whole(val(l, 'start'), 1),
            format: val(l, 'numFmt') ?? 'decimal',
            text: unescaped(val(l, 'lvlText') ?? ''),
            mark: bulletMark(l, unescaped(val(l, 'lvlText') ?? '')),
            legal: on(l, 'isLgl'),
            restarts: val(l, 'lvlRestart') !== '0',
            style: val(l, 'pStyle'),
          },
        ] as const,
      ];
    }),
  );
}

function stylesIn(xml: string): { styles: Map<string, ParagraphStyle>; standard: string | null } {
  const styles = new Map<string, ParagraphStyle>();
  let standard: string | null = null;
  for (const s of elements(xml, 'style')) {
    const open = s.slice(0, s.indexOf('>') + 1);
    const id = attr(open, 'styleId');
    if (!id) continue;
    if (attr(open, 'type') === 'paragraph' && /w:default="(?:1|true|on)"/.test(open)) standard = id;
    const numbering = elements(s, 'numPr')[0] ?? '';
    const level = val(numbering, 'ilvl');
    styles.set(id, {
      list: val(numbering, 'numId'),
      level: level === null ? null : whole(level, 0),
      basedOn: val(s, 'basedOn'),
    });
  }
  return { styles, standard };
}

function listsIn(xml: string, styles: Map<string, ParagraphStyle>): Map<string, List> {
  const definitions = new Map(
    elements(xml, 'abstractNum').map((a) => [
      attr(a, 'abstractNumId') ?? '',
      { levels: levelsIn(a), link: val(a, 'numStyleLink') },
    ]),
  );
  const nums = new Map(elements(xml, 'num').map((n) => [attr(n, 'numId') ?? '', n]));
  const definitionOf = (num: string, depth = 0): string => {
    const id = val(num, 'abstractNumId') ?? '';
    // A list style: its definition is the one its style's own list uses.
    const link = definitions.get(id)?.link;
    const linked = link ? nums.get(styles.get(link)?.list ?? '') : undefined;
    return linked && linked !== num && depth < 5 ? definitionOf(linked, depth + 1) : id;
  };
  return new Map(
    [...nums].map(([id, num]) => {
      const counter = definitionOf(num);
      const levels: Levels = new Map(definitions.get(counter)?.levels ?? []);
      const startsAt = new Map<number, number>();
      for (const o of elements(num, 'lvlOverride')) {
        const index = whole(attr(o, 'ilvl'), 0);
        for (const [i, l] of levelsIn(o)) levels.set(i, l);
        const start = val(o, 'startOverride');
        if (start !== null) startsAt.set(index, whole(start, 1));
      }
      return [id, { counter, levels, startsAt }] as const;
    }),
  );
}

const letters = (n: number) => {
  // Word goes on with aa, bb, cc after z.
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.min(Math.floor((n - 1) / 26) + 1, 20));
};
const ROMAN = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
] as const;
const roman = (n: number) => {
  let out = '';
  let left = n;
  for (const [size, text] of ROMAN) {
    while (left >= size) {
      out += text;
      left -= size;
    }
  }
  return out;
};
/** One number as its level writes it; a format not listed is a plain 1, 2, 3. */
export function numberText(n: number, format: string): string {
  if (n < 1 || n > 3999) return String(n);
  switch (format) {
    case 'lowerLetter':
      return letters(n);
    case 'upperLetter':
      return letters(n).toUpperCase();
    case 'lowerRoman':
      return roman(n);
    case 'upperRoman':
      return roman(n).toUpperCase();
    case 'decimalZero':
      return String(n).padStart(2, '0');
    case 'ordinal': {
      const tens = n % 100;
      const end = tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
      return `${n}${end}`;
    }
    default:
      return String(n);
  }
}

/** Where the copies of a drawing's text sit that the Word reader skips (it reads the fallback). */
function skipped(xml: string): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let from = 0;
  for (const m of xml.matchAll(/<(\/?)mc:Choice\b[^>]*>/g)) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) out.push([from, m.index]);
    } else {
      if (depth === 0) from = m.index;
      depth += 1;
    }
  }
  return out;
}

/** document.xml with each numbered paragraph's number written as a marker run at its start. */
export function markNumbers(xml: string, numberingXml: string, stylesXml: string): string {
  const { styles, standard } = stylesIn(stylesXml);
  const lists = listsIn(numberingXml, styles);
  if (lists.size === 0) return xml;

  /** The list and level a style gives, through the styles it is based on. */
  const fromStyle = (id: string | null) => {
    let list: string | null = null;
    let level: number | null = null;
    let owner = id;
    for (let at = id, i = 0; at && i < 20; i += 1) {
      const s = styles.get(at);
      if (!s) break;
      if (list === null && s.list !== null) {
        list = s.list;
        owner = at;
      }
      level ??= s.level;
      at = s.basedOn;
    }
    if (list !== null && level === null) {
      const own = [...(lists.get(list)?.levels ?? [])].find(([, l]) => l.style === owner);
      level = own?.[0] ?? null;
    }
    return { list, level };
  };

  const counts = new Map<string, Map<number, number>>();
  const used = new Set<string>();
  const next = (id: string, index: number): string | null => {
    const list = lists.get(id);
    const level = list?.levels.get(index);
    if (!list || !level) return null;
    const count = counts.get(list.counter) ?? new Map<number, number>();
    counts.set(list.counter, count);
    if (!used.has(id)) {
      used.add(id);
      for (const [i, start] of list.startsAt) count.set(i, start - 1);
    }
    count.set(index, count.has(index) ? count.get(index)! + 1 : level.start);
    for (const i of [...count.keys()])
      if (i > index && (list.levels.get(i)?.restarts ?? true)) count.delete(i);
    if (level.format === 'bullet') return level.mark;
    if (level.format === 'none') return level.text.replace(/%\d/g, '').trim();
    return level.text
      .replace(/%(\d)/g, (_, d: string) => {
        const i = Number(d) - 1;
        const at = list.levels.get(i);
        if (!at) return '';
        if (!count.has(i)) count.set(i, at.start);
        return numberText(count.get(i)!, level.legal ? 'decimal' : at.format);
      })
      .trim();
  };

  const skip = skipped(xml);
  let past = 0;
  // A paragraph with no properties can still be numbered by the firm's standard style.
  return xml.replace(
    /<w:p(?:\s[^>]*[^/>])?>(\s*<w:pPr(?:\s[^>/]*)?>([\s\S]*?)<\/w:pPr>)?/g,
    (whole_, _props: string | undefined, inner: string | undefined, at: number) => {
      while (past < skip.length && skip[past]![1] <= at) past += 1;
      if (past < skip.length && at > skip[past]![0]) return whole_;
      const own = elements(inner ?? '', 'numPr')[0] ?? '';
      const style = fromStyle(val(inner ?? '', 'pStyle') ?? standard);
      const list = val(own, 'numId') ?? style.list;
      if (list === null) return whole_;
      const ownLevel = val(own, 'ilvl');
      // List 0 takes a paragraph out of its style's list: an empty number says so.
      const label =
        list === '0' ? '' : next(list, ownLevel !== null ? whole(ownLevel, 0) : (style.level ?? 0));
      if (label === null) return whole_;
      const text = `${OPEN}${escaped(label)}${CLOSE}`;
      return `${whole_}<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    },
  );
}
