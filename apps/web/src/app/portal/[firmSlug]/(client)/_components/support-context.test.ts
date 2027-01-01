import { describe, expect, it } from 'vitest';
import { keepReference, keptReference, supportHref, supportPage } from './support-context';

const memory = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    keys: () => [...kept.keys()],
  };
};

describe('Contact Support context (Client Portal Review 3 R13)', () => {
  it('names the page, with or without a record open on it', () => {
    expect(supportPage('/firm-b/home', 'firm-b')).toBe('Home');
    expect(supportPage('/firm-b/invoices/abc', 'firm-b')).toBe('Receipts & Invoices');
    expect(supportPage('/firm-b/pending-items', 'firm-b')).toBe('Pending Items');
    expect(supportPage('/firm-b/somewhere', 'firm-b')).toBe('the portal');
  });

  it('puts only the page in the address, and that a reference was asked for', () => {
    expect(supportHref('firm-b', 'Tax Returns')).toBe(
      '/firm-b/messages?support=1&page=Tax+Returns',
    );
    expect(supportHref('firm-b', 'Tax Returns', true)).toBe(
      '/firm-b/messages?support=1&page=Tax+Returns&ref=1',
    );
  });

  it('keeps the reference for the login that asked, where signing out removes it', () => {
    const store = memory();
    keepReference(store, 'firm-b', 'u1', 'Invoice INV-0001');
    expect(keptReference(store, 'firm-b', 'u1')).toBe('Invoice INV-0001');
    expect(keptReference(store, 'firm-b', 'u2')).toBeNull();
    expect(store.keys()[0]).toMatch(/^firmivra\.portal\.message-draft\./);
    expect(keptReference(null, 'firm-b', 'u1')).toBeNull();
  });
});
