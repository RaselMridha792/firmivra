import { describe, expect, it } from 'vitest';
import {
  EMPTY_FAQ_QUESTION,
  FAQ_ITEMS,
  FAQ_TOPICS,
  faqCountLabel,
  faqQuestionBody,
  filterFaq,
} from './site-faq';
import { checkInquiry } from './website-inquiry';

describe('website FAQ filter', () => {
  it('shows every question for All topics and an empty search', () => {
    expect(filterFaq(FAQ_ITEMS, 'all', '')).toHaveLength(FAQ_ITEMS.length);
    expect(filterFaq(FAQ_ITEMS, 'all', '   ')).toHaveLength(FAQ_ITEMS.length);
  });

  it('keeps only the chosen topic', () => {
    const billing = filterFaq(FAQ_ITEMS, 'billing', '');
    expect(billing.map((i) => i.id)).toEqual(['faq-billing-reporting', 'faq-pricing']);
  });

  it('matches word starts in the label, question and answer, ignoring case and accents', () => {
    expect(filterFaq(FAQ_ITEMS, 'all', 'INVOIC').map((i) => i.id)).toEqual([
      'faq-billing-reporting',
    ]);
    expect(filterFaq(FAQ_ITEMS, 'all', 'firmsígn').map((i) => i.id)).toContain('faq-firmsign');
    // Every word must match.
    expect(filterFaq(FAQ_ITEMS, 'all', 'payroll ledger').map((i) => i.id)).toEqual([
      'faq-billing-reporting',
      'faq-specialist-tools',
    ]);
  });

  it('combines the topic and the search, and can find nothing', () => {
    expect(filterFaq(FAQ_ITEMS, 'overview', 'payroll').map((i) => i.id)).toEqual([
      'faq-who-is-it-for',
    ]);
    expect(filterFaq(FAQ_ITEMS, 'all', 'zebra')).toEqual([]);
  });

  it('every question has a topic from the filter list and a unique id', () => {
    const topics = new Set<string>(FAQ_TOPICS.map((t) => t.id));
    for (const item of FAQ_ITEMS) expect(topics.has(item.topic)).toBe(true);
    expect(new Set(FAQ_ITEMS.map((i) => i.id)).size).toBe(FAQ_ITEMS.length);
  });

  it('counts in the singular and plural', () => {
    expect(faqCountLabel(1)).toBe('1 question');
    expect(faqCountLabel(0)).toBe('0 questions');
    expect(faqCountLabel(12)).toBe('12 questions');
  });
});

describe('FAQ > Ask a Question (FIR-70 H11)', () => {
  it('says what an empty question needs', () => {
    const checked = checkInquiry(faqQuestionBody(EMPTY_FAQ_QUESTION));
    expect(checked).toEqual({
      ok: false,
      errors: {
        name: 'Enter your name.',
        email: 'Enter a valid email address.',
        message: 'Enter your question.',
      },
    });
  });

  it('sends a question with the optional phone left empty', () => {
    const checked = checkInquiry(
      faqQuestionBody({
        ...EMPTY_FAQ_QUESTION,
        name: 'Morgan Test',
        email: 'morgan@example.com',
        message: 'Can clients upload from a phone?',
      }),
    );
    expect(checked.ok).toBe(true);
  });

  it('keeps the honeypot only when a bot filled it', () => {
    expect('website' in faqQuestionBody(EMPTY_FAQ_QUESTION)).toBe(false);
    expect(faqQuestionBody({ ...EMPTY_FAQ_QUESTION, website: 'x' })).toMatchObject({
      website: 'x',
    });
  });
});
