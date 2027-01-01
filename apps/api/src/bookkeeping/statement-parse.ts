import type { StatementSource } from '@firmivra/types';
import type { StatementTextLine } from './statement-text.js';

// Flow-N12: a statement's printed lines turned into a proposal: the statement dates, the
// beginning and ending balances, and the transaction lines with their effect on the balance the
// statement shows (money in the bank, or owed on a card or loan: the ledger's own sign, see
// effectOf). Every value keeps the page and the printed line it came from. A best effort that
// staff check: a line whose sign the statement does not show says so (signKnown false).

type AccountType = 'BANK' | 'CREDIT_CARD' | 'LOAN' | 'OTHER';

interface Token {
  text: string;
  /** Where the token sits across the line, in points (its middle). */
  mid: number;
}

interface Amount {
  cents: number;
  /** Printed with a minus or in brackets. */
  negative: boolean;
  /** CR or DR after the figure. */
  mark: 'CR' | 'DR' | null;
  mid: number;
  /** The first and last token of the figure. */
  from: number;
  to: number;
}

interface Day {
  month: number;
  day: number;
  year: number | null;
  /** Tokens used. */
  used: number;
}

export interface ParsedLine {
  date: string;
  description: string;
  effectCents: number;
  signKnown: boolean;
  source: StatementSource;
}

export interface ParsedStatement {
  statementStart: { value: string; source: StatementSource } | null;
  statementEnd: { value: string; source: StatementSource } | null;
  beginningBalance: { cents: number; source: StatementSource } | null;
  endingBalance: { cents: number; source: StatementSource } | null;
  lines: ParsedLine[];
}

const SOURCE_TEXT = 200;
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** A month's number (1 to 12) from its name or its short form (Jan, Sept.), or 0. */
const monthOf = (word: string) => {
  const w = word.replace(/\.$/, '').toLowerCase();
  if (w.length < 3) return 0;
  if (w === 'sept') return 9;
  return MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w) + 1;
};
const MONEY = /^\(?([-−])?\$?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\)?([-−])?$/;
const BEGIN =
  /\b(beginning|opening|previous|starting|prior)\s+(statement\s+)?balance\b|\bbalance\s+(brought\s+)?forward\b/i;
const END = /\b(ending|closing|new)\s+(statement\s+)?balance\b/i;
const PERIOD = /period|statement|through|thru|\bfrom\b|\bto\b|[-–]/i;
const SKIP_SECTION = /daily\s+(ending\s+)?balance|balance\s+summary|summary\s+of\s+balance/i;
const TOTAL = /^(total|subtotal)\b/i;
/** Words that make a short line an account or page heading, never a section of lines. */
const NOT_SECTION = /account|statement|number|checking|savings|summary|page|period/i;

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const valid = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** The line's words, each placed across the line by its share of its cell. */
function tokensOf(line: StatementTextLine): Token[] {
  const out: Token[] = [];
  for (const cell of line.cells) {
    const words = cell.text.split(' ').filter(Boolean);
    const length = cell.text.length || 1;
    let at = 0;
    for (const word of words) {
      const start = cell.text.indexOf(word, at);
      at = start + word.length;
      out.push({ text: word, mid: cell.x + ((start + word.length / 2) / length) * cell.w });
    }
  }
  return out;
}

const textOf = (line: StatementTextLine) => line.cells.map((c) => c.text).join(' ');
const sourceOf = (line: StatementTextLine): StatementSource => ({
  page: line.page,
  text: textOf(line).slice(0, SOURCE_TEXT),
});

/** A date starting at token i: 01/05, 01/05/2040, 1-5-40, 2040-01-05, Jan 5, Jan 5, 2040. */
function dayAt(tokens: readonly Token[], i: number): Day | null {
  const t = tokens[i]?.text.replace(/[,:]$/, '');
  if (!t) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return check(Number(m[2]), Number(m[3]), Number(m[1]), 1);
  m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(t);
  if (m) return check(Number(m[1]), Number(m[2]), m[3] ? fullYear(m[3]) : null, 1);
  const month = monthOf(t);
  if (!month) return null;
  const d = /^(\d{1,2}),?$/.exec(tokens[i + 1]?.text ?? '');
  if (!d) return null;
  const y = /^(\d{4}),?$/.exec(tokens[i + 2]?.text ?? '');
  return check(month, Number(d[1]), y ? Number(y[1]) : null, y ? 3 : 2);
}

function check(month: number, day: number, year: number | null, used: number): Day | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year !== null && !valid(year, month, day)) return null;
  return { month, day, year, used };
}

/** The figures on a line, with a $ before or a CR/DR after taken in. */
function amountsOf(tokens: readonly Token[], from = 0): Amount[] {
  const out: Amount[] = [];
  for (let i = from; i < tokens.length; i += 1) {
    let text = tokens[i]!.text;
    const first = i;
    if (text === '$' && tokens[i + 1]) {
      i += 1;
      text = tokens[i]!.text;
    }
    let mark: Amount['mark'] = null;
    const glued = /^(.*\d)(CR|DR)$/i.exec(text);
    if (glued) {
      text = glued[1]!;
      mark = glued[2]!.toUpperCase() as 'CR' | 'DR';
    }
    const m = MONEY.exec(text);
    if (!m) continue;
    const next = tokens[i + 1]?.text.toUpperCase();
    if (!mark && (next === 'CR' || next === 'DR')) {
      mark = next;
      i += 1;
    }
    const cents = Number(m[2]!.replace(/,/g, '')) * 100 + Number(m[3]);
    out.push({
      cents,
      negative: !!m[1] || !!m[4] || (text.startsWith('(') && text.endsWith(')')),
      mark,
      mid: tokens[first]!.mid,
      from: first,
      to: i,
    });
  }
  return out;
}

/**
 * A column's (or section's) effect on the balance shown: +1 adds, -1 takes away, 0 is a plain
 * amount, 'BALANCE' is the running balance. Null: not a column word.
 */
function columnOf(text: string, owed: boolean): 1 | -1 | 0 | 'BALANCE' | null {
  const t = text.toLowerCase();
  if (/balance/.test(t)) return 'BALANCE';
  if (owed) {
    if (/payment|credit/.test(t)) return -1;
    if (/charge|purchase|debit|fee|interest|advance/.test(t)) return 1;
  } else {
    if (/deposit|addition|credit/.test(t)) return 1;
    if (/withdraw|subtraction|debit|check|payment|fee|charge|purchase/.test(t)) return -1;
  }
  if (/^amount/.test(t)) return 0;
  return null;
}

const HEADER_WORDS = /^(date|posted|posting|description|details|transaction|amount|balance)/i;

/** A column header line: two or more column words and no figures. */
function headerOf(line: StatementTextLine, owed: boolean) {
  const cols: { mid: number; kind: 1 | -1 | 0 | 'BALANCE' }[] = [];
  let words = 0;
  for (const cell of line.cells) {
    if (HEADER_WORDS.test(cell.text) || columnOf(cell.text, owed) !== null) words += 1;
    const kind = columnOf(cell.text, owed);
    if (kind !== null) cols.push({ mid: cell.x + cell.w / 2, kind });
  }
  return words >= 2 && line.cells.length >= 2 ? cols : null;
}

/** The statement's year for a day printed without one: the latest not after the end + 7 days. */
function withYear(d: Day, end: string): string | null {
  if (d.year !== null) return iso(d.year, d.month, d.day);
  const endYear = Number(end.slice(0, 4));
  const limit = new Date(`${end}T00:00:00Z`).getTime() + 7 * 86_400_000;
  for (const y of [endYear, endYear - 1]) {
    if (!valid(y, d.month, d.day)) continue;
    if (Date.UTC(y, d.month - 1, d.day) <= limit) return iso(y, d.month, d.day);
  }
  return null;
}

/** A balance as the ledger counts it: owed on a card or loan, CR is a credit balance. */
function balanceOf(a: Amount, owed: boolean): number {
  const minus = a.negative || (owed ? a.mark === 'CR' : a.mark === 'DR');
  return minus ? -a.cents : a.cents;
}

/**
 * The proposal from a statement's lines. `fallbackEnd` (the reconciliation's statement end) gives
 * the year to days printed without one when the statement shows no period.
 */
export function parseStatement(
  lines: readonly StatementTextLine[],
  accountType: AccountType,
  fallbackEnd: string,
): ParsedStatement {
  const owed = accountType === 'CREDIT_CARD' || accountType === 'LOAN';
  const out: ParsedStatement = {
    statementStart: null,
    statementEnd: null,
    beginningBalance: null,
    endingBalance: null,
    lines: [],
  };
  const tokenised = lines.map((l) => ({ line: l, tokens: tokensOf(l), text: textOf(l) }));

  // Pass 1: the period and the balances (the first of each, usually the summary at the top).
  for (const { line, tokens, text } of tokenised) {
    const figures = amountsOf(tokens);
    if (!out.statementStart && !figures.length && PERIOD.test(text)) {
      const found: { value: string; at: number }[] = [];
      for (let i = 0; i < tokens.length; i += 1) {
        const d = dayAt(tokens, i);
        if (d && d.year !== null) {
          found.push({ value: iso(d.year, d.month, d.day), at: i });
          i += d.used - 1;
        }
      }
      if (found.length >= 2) {
        const [a, b] = [found[0]!.value, found[1]!.value].sort();
        out.statementStart = { value: a!, source: sourceOf(line) };
        out.statementEnd = { value: b!, source: sourceOf(line) };
      }
    }
    const last = figures.at(-1);
    if (!last) continue;
    if (!out.beginningBalance && BEGIN.test(text))
      out.beginningBalance = { cents: balanceOf(last, owed), source: sourceOf(line) };
    else if (!out.endingBalance && END.test(text))
      out.endingBalance = { cents: balanceOf(last, owed), source: sourceOf(line) };
  }
  const end = out.statementEnd?.value ?? fallbackEnd;

  // Pass 2: the transaction lines.
  let columns: ReturnType<typeof headerOf> = null;
  let section: 1 | -1 | 'SKIP' | null = null;
  let running = out.beginningBalance?.cents ?? null;
  for (const { line, tokens, text } of tokenised) {
    const d = dayAt(tokens, 0);
    const figures = amountsOf(tokens, d ? d.used : 0);
    if (!d) {
      const header = figures.length ? null : headerOf(line, owed);
      if (header) {
        columns = header;
        section = null;
      } else if (!figures.length && tokens.length <= 8) {
        if (SKIP_SECTION.test(text)) section = 'SKIP';
        else if (!NOT_SECTION.test(text)) {
          const kind = columnOf(text, owed);
          if (kind === 1 || kind === -1) section = kind;
        }
      }
      continue;
    }
    if (section === 'SKIP' || !figures.length || BEGIN.test(text) || END.test(text)) continue;
    const date = withYear(d, end);
    if (!date) continue;
    // A second date (the posting date) right after the first is not the description.
    let from = d.used;
    const posted = dayAt(tokens, from);
    if (posted) from += posted.used;
    const description = tokens
      .slice(from, figures[0]!.from)
      .map((t) => t.text)
      .join(' ')
      .trim();
    if (!description || TOTAL.test(description)) continue;

    const nearest = (a: Amount) =>
      columns?.length
        ? columns.reduce((best, c) =>
            Math.abs(c.mid - a.mid) < Math.abs(best.mid - a.mid) ? c : best,
          ).kind
        : null;
    let balance: Amount | null = null;
    let amounts = figures;
    const lastKind = nearest(figures.at(-1)!);
    if (figures.length >= 2 && (lastKind === 'BALANCE' || !columns?.length)) {
      balance = figures.at(-1)!;
      amounts = figures.slice(0, -1);
    }
    const amount = amounts[0];
    if (!amount) continue;

    let sign: 1 | -1 | null = null;
    if (amount.negative) sign = -1;
    else if (amount.mark) sign = (amount.mark === 'CR') === owed ? -1 : 1;
    if (sign === null) {
      const kind = nearest(amount);
      if (kind === 1 || kind === -1) sign = kind;
    }
    const after = balance ? balanceOf(balance, owed) : null;
    if (sign === null && after !== null && running !== null) {
      const delta = after - running;
      if (Math.abs(delta) === amount.cents && delta !== 0) sign = delta > 0 ? 1 : -1;
    }
    if (sign === null && (section === 1 || section === -1)) sign = section;
    if (after !== null) running = after;
    else if (running !== null && sign !== null) running += sign * amount.cents;

    out.lines.push({
      date,
      description: description.slice(0, SOURCE_TEXT),
      // Unsure: most lines spend (a bank withdrawal, a card charge).
      effectCents: (sign ?? (owed ? 1 : -1)) * amount.cents,
      signKnown: sign !== null,
      source: sourceOf(line),
    });
  }
  return out;
}

export interface LedgerLine {
  id: string;
  date: string;
  description: string;
  effectCents: number;
  /** Cleared in this reconciliation. */
  cleared: boolean;
}

export interface MatchedLine extends ParsedLine {
  transactionId: string | null;
  cleared: boolean;
}

const MATCH_DAYS = 3;
const daysBetween = (a: string, b: string) =>
  Math.abs(new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) /
  86_400_000;

/**
 * Each statement line against the ledger: the same effect (the same amount when the statement
 * shows no sign), dated within 3 days, the closest first; one ledger line matches once. The
 * ledger lines left over that fall within the statement's dates are "in the ledger only".
 */
export function matchLines(
  lines: readonly ParsedLine[],
  ledger: readonly LedgerLine[],
  range: { start: string; end: string },
): { lines: MatchedLine[]; ledgerOnly: LedgerLine[] } {
  const used = new Set<string>();
  const order = lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i);
  const result: MatchedLine[] = lines.map((l) => ({ ...l, transactionId: null, cleared: false }));
  for (const { l, i } of order) {
    let best: LedgerLine | null = null;
    for (const t of ledger) {
      if (used.has(t.id)) continue;
      const same = l.signKnown
        ? t.effectCents === l.effectCents
        : Math.abs(t.effectCents) === Math.abs(l.effectCents);
      if (!same || daysBetween(t.date, l.date) > MATCH_DAYS) continue;
      if (!best || daysBetween(t.date, l.date) < daysBetween(best.date, l.date)) best = t;
    }
    if (!best) continue;
    used.add(best.id);
    // The ledger knows the direction a statement did not print.
    result[i] = {
      ...l,
      effectCents: best.effectCents,
      transactionId: best.id,
      cleared: best.cleared,
    };
  }
  const ledgerOnly = ledger.filter(
    (t) => !used.has(t.id) && t.date >= range.start && t.date <= range.end,
  );
  return { lines: result, ledgerOnly };
}
