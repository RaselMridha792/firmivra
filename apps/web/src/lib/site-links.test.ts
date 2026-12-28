import { describe, expect, it } from 'vitest';
import { copyrightYear, isCurrentSitePage, SITE_NAV, siteAccountLinks } from './site-links';

describe('siteAccountLinks', () => {
  it('opens firm sign-in and the firm application on the configured workspace host', () => {
    expect(siteAccountLinks({ APP_BASE_URL: 'https://app.dev.firmivra.com' })).toEqual({
      logIn: 'https://app.dev.firmivra.com/sign-in',
      signUp: 'https://app.dev.firmivra.com/apply',
      trial: 'https://app.dev.firmivra.com/apply',
    });
  });

  it('falls back to the local workspace host when nothing is configured', () => {
    expect(siteAccountLinks({}).logIn).toBe('http://app.localhost:3000/sign-in');
    expect(siteAccountLinks({ APP_BASE_URL: '' }).signUp).toBe('http://app.localhost:3000/apply');
  });

  it('ignores a path on the base URL rather than nesting under it', () => {
    expect(siteAccountLinks({ APP_BASE_URL: 'https://app.example.test/x/' }).logIn).toBe(
      'https://app.example.test/sign-in',
    );
  });
});

describe('isCurrentSitePage', () => {
  it('marks Home only on the root path', () => {
    expect(isCurrentSitePage('/', '/')).toBe(true);
    expect(isCurrentSitePage('/', '/pricing')).toBe(false);
  });

  it('matches a page, its trailing slash and its sub-pages, never a longer name', () => {
    expect(isCurrentSitePage('/pricing', '/pricing')).toBe(true);
    expect(isCurrentSitePage('/pricing', '/pricing/')).toBe(true);
    expect(isCurrentSitePage('/pricing', '/pricing/solo')).toBe(true);
    expect(isCurrentSitePage('/pricing', '/pricingx')).toBe(false);
  });
});

describe('SITE_NAV', () => {
  it('lists the seven header pages in the design order', () => {
    expect(SITE_NAV.map((i) => i.label)).toEqual([
      'Home',
      'Products',
      'Packages & Pricing',
      'About',
      'FAQ',
      'Contact Us',
      'Help & Support',
    ]);
  });
});

describe('copyrightYear', () => {
  it('is the UTC year of the given moment', () => {
    expect(copyrightYear(new Date('2027-01-01T00:30:00Z'))).toBe(2027);
    expect(copyrightYear(new Date('2026-12-31T23:59:59Z'))).toBe(2026);
  });
});
