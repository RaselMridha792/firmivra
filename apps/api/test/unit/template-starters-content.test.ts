// R3-R07: the 48 starter templates' content, checked one by one (no database). What they ask the
// client to do goes through a secure link, never email; dates, people and amounts come from merge
// fields (nothing written in); the wording is neutral; and each kind has a place that uses it.
import { describe, expect, it } from 'vitest';
import { STARTERS } from '../../src/templates/template-starters.js';
import { AUTOMATION_KINDS } from '../../src/templates/templates.common.js';

const text = (s: (typeof STARTERS)[number]) =>
  `${s.subject ?? ''} ${s.body}`.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const has = (s: (typeof STARTERS)[number], ...fields: string[]) =>
  fields.some((f) => text(s).includes(`[${f}]`));
/** Anything that opens the secure portal. */
const PORTAL = ['Client Portal Link', 'Portal Message Link'];
/** Who reads it: a client (most kinds) or the firm's own staff (tasks). */
const toClient = (s: (typeof STARTERS)[number]) => s.kind !== 'TASK';

describe('starter templates: content (R3-R07)', () => {
  it('ask for documents only through the secure upload link or the portal', () => {
    for (const s of STARTERS.filter(toClient)) {
      if (
        !/\b(upload|send us|provide)\b[^.]*\b(documents?|forms?|statements?|records?)\b/i.test(
          text(s),
        )
      )
        continue;
      expect(
        has(s, 'Document Upload Link', 'Organizer Link', ...PORTAL),
        `${s.key} asks for documents without a secure link`,
      ).toBe(true);
    }
  });

  it('ask for a signature only through the signature link or the portal', () => {
    for (const s of STARTERS.filter(toClient)) {
      if (!/\b(sign|e-sign|signature)\b/i.test(text(s).replace(/\[[^\]]+\]/g, ''))) continue;
      expect(has(s, 'Signature Link', ...PORTAL), `${s.key} asks to sign without a link`).toBe(
        true,
      );
    }
  });

  it('ask for a payment only through the payment link or the portal', () => {
    for (const s of STARTERS.filter(toClient)) {
      // Asks the client to pay the firm (not, say, an extension's note on when tax is due).
      const asks =
        /\b(please pay|pay (your|the|this|an?) (invoice|balance|bill)|make (a|your) payment|pay online)\b/i;
      if (!asks.test(text(s).replace(/\[[^\]]+\]/g, ''))) continue;
      expect(has(s, 'Payment Link', ...PORTAL), `${s.key} asks to pay without a link`).toBe(true);
    }
  });

  it('never ask for sensitive data by email or text', () => {
    for (const s of STARTERS) {
      expect(text(s), s.key).not.toMatch(
        /\b(email|e-mail|text|reply with)\b[^.]*\b(ssn|social security|bank account|account number|password)\b/i,
      );
    }
  });

  it('write in no date, month, weekday, amount or person: merge fields bring them', () => {
    for (const s of STARTERS) {
      const words = text(s).replace(/\[[^\]]+\]/g, '');
      expect(words, s.key).not.toMatch(
        /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/,
      );
      expect(words, s.key).not.toMatch(
        /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/,
      );
      expect(words, s.key).not.toMatch(/\b\d{1,2}\/\d{1,2}\b|\b20\d\d\b|\$\s?\d/);
      expect(words, s.key).not.toMatch(/\b(Mr|Mrs|Ms|Miss)\.?\s|\b(Sir|Madam)\b/);
    }
  });

  it('greet the client by a merge field, never by a written-in name', () => {
    for (const s of STARTERS.filter(toClient)) {
      const greeting = text(s).match(/\b(Hello|Hi|Dear)\b\s+([^,]+),/);
      if (greeting) expect(greeting[2], s.key).toMatch(/^\[[^\]]+\]$/);
    }
  });

  it('the rules above find starters to check (none passes by matching nothing)', () => {
    const plain = (s: (typeof STARTERS)[number]) => text(s).replace(/\[[^\]]+\]/g, '');
    const count = (re: RegExp) => STARTERS.filter(toClient).filter((s) => re.test(plain(s))).length;
    expect(count(/\b(upload|send us|provide)\b/i)).toBeGreaterThan(5);
    expect(count(/\b(sign|signature)\b/i)).toBeGreaterThan(2);
    expect(
      count(
        /\b(please pay|pay (your|the|this|an?) (invoice|balance|bill)|make (a|your) payment|pay online)\b/i,
      ),
    ).toBeGreaterThan(1);
  });

  it('each kind has a place in the product that uses it (downstream)', () => {
    // Automations send EMAIL, SMS, PORTAL_MESSAGE and TASK; the other kinds are picked in their
    // own screen (appointments, invoices, documents, engagement, notices, communications…).
    const own: Record<string, string> = {
      APPOINTMENT: 'Appointments',
      BOOKKEEPING: 'Bookkeeping',
      CAMPAIGN: 'Communications',
      DOCUMENT_REQUEST: 'Document requests',
      ENGAGEMENT_AGREEMENT: 'Engagement letters',
      INVOICE_PAYMENT: 'Invoices',
      LEAD_FOLLOW_UP: 'Leads',
      LETTER_NOTICE: 'Letters and notices',
      PAYROLL: 'Payroll',
    };
    for (const s of STARTERS) {
      expect(AUTOMATION_KINDS.has(s.kind) || s.kind in own, `${s.key} (${s.kind})`).toBe(true);
    }
  });
});
