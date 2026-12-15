import { describe, expect, it } from 'vitest';
import { menuState } from './portal-menu';

const slug = 'test-firm-b';
const home = `/${slug}/home`;

describe('the portal menu line lit on each page', () => {
  it('lights Home fully on Home alone', () => {
    expect(menuState(home, slug, home)).toBe('active');
  });

  it('softly lights Home on its own pages: Business, Tax Returns and Pending Items (R01)', () => {
    for (const page of ['business', 'taxes', 'pending-items']) {
      expect(menuState(`/${slug}/${page}`, slug, home)).toBe('related');
    }
  });

  it('does not light Home on another line’s page or the notification center', () => {
    expect(menuState(`/${slug}/invoices`, slug, home)).toBeUndefined();
    expect(menuState(`/${slug}/notifications`, slug, home)).toBeUndefined();
  });

  it('lights a line on its sub-pages, and My Documents on a request packet', () => {
    expect(menuState(`/${slug}/invoices/abc`, slug, `/${slug}/invoices`)).toBe('active');
    expect(menuState(`/${slug}/requests/abc`, slug, `/${slug}/documents`)).toBe('active');
  });
});
