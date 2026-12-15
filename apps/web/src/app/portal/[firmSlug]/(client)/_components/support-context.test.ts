import { describe, expect, it } from 'vitest';
import { supportContext, supportHref } from './support-context';

describe('Contact Support context (Client Portal Review 3 R13)', () => {
  it('names the page and keeps the item open on it as a reference', () => {
    expect(supportContext('/firm-b/invoices/abc', 'firm-b')).toEqual({
      page: 'Receipts & Invoices',
      reference: '/invoices/abc',
    });
  });

  it('has no reference on a list page and a plain name for an unknown one', () => {
    expect(supportContext('/firm-b/home', 'firm-b')).toEqual({ page: 'Home', reference: null });
    expect(supportContext('/firm-b/somewhere', 'firm-b').page).toBe('the portal');
  });

  it('adds the reference only when the client asks', () => {
    const context = { page: 'Tax Returns', reference: '/taxes/1' };
    expect(supportHref('firm-b', context, false)).toBe(
      '/firm-b/messages?support=1&page=Tax+Returns',
    );
    expect(supportHref('firm-b', context, true)).toBe(
      '/firm-b/messages?support=1&page=Tax+Returns&ref=%2Ftaxes%2F1',
    );
  });
});
