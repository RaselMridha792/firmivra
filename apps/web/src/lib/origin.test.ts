import { describe, expect, it } from 'vitest';
import { mergeListQuery, pageOf, readListQuery } from './list-query';
import { originLabel, safeOrigin, withOrigin, withSavedSeries } from './origin';

describe('safeOrigin (SH1)', () => {
  it('keeps a path on this site with its query', () => {
    expect(safeOrigin('/payroll?tab=PAST_DUE&q=Fake')).toBe('/payroll?tab=PAST_DUE&q=Fake');
    expect(
      safeOrigin('/bookkeeping/clients/0199c0f0-9c00-7000-8000-000000000001?tab=Reports'),
    ).toBe('/bookkeeping/clients/0199c0f0-9c00-7000-8000-000000000001?tab=Reports');
  });

  it('never follows another host, a scheme or a broken value', () => {
    for (const bad of [
      'https://evil.example/payroll',
      '//evil.example/x',
      '/\\evil.example',
      'javascript:alert(1)',
      'payroll',
      '/pay\nroll',
      `/${'x'.repeat(2001)}`,
      null,
      42,
    ]) {
      expect(safeOrigin(bad)).toBeNull();
    }
  });
});

describe('withOrigin', () => {
  it('adds from= and keeps the link’s own query and hash', () => {
    expect(withOrigin('/tasks/new', '/payroll?tab=ALL')).toBe(
      '/tasks/new?from=%2Fpayroll%3Ftab%3DALL',
    );
    expect(withOrigin('/documents?clientId=abc#top', '/bookkeeping')).toBe(
      '/documents?clientId=abc&from=%2Fbookkeeping#top',
    );
    expect(withOrigin('/tasks/new', 'https://evil.example')).toBe('/tasks/new');
  });

  it('names the place', () => {
    expect(originLabel('/payroll/clients/x?tab=runs')).toBe('Payroll');
    expect(originLabel('/bookkeeping')).toBe('Bookkeeping');
    expect(originLabel('/tax-returns/x')).toBe('Tax Returns');
    expect(originLabel('/somewhere-else')).toBe('Previous Page');
    // CD-F05: Add Deadline's way back to the list.
    expect(originLabel('/compliance?tab=all&range=ALL&type=OTHER')).toBe('Compliance & Deadlines');
    // RP-F03: the Report Library, with its tab and page.
    expect(originLabel('/reports/library?tab=saved&page=2')).toBe('Report Library');
    expect(originLabel('/reports/library-x')).toBe('Reports');
    // CD-F16: a record opened from Compliance's Logs goes back to the setup page's tab.
    expect(originLabel('/compliance/recurring/new?tab=logs&logq=Form')).toBe(
      'Recurring Deadline Setup',
    );
    expect(originLabel('/compliance/recurring-x')).toBe('Compliance & Deadlines');
    // RP-F01: the overview, with its range and comparison.
    expect(originLabel('/reports?range=last_month&compare=NONE')).toBe('Reports');
    // TP-F01: a template opened from a library or the Templates overview.
    expect(originLabel('/templates/library/email?status=DRAFT&tag=VIP&sort=name')).toBe(
      'Template Library',
    );
    expect(originLabel('/templates?view=mine&q=Fake')).toBe('Templates');
    expect(originLabel('/templates/0199c0f0-3e00-7000-8000-000000000001/edit')).toBe('Templates');
    // IP-F11: Templates or Reports opened from Invoices go back to its list, filters and all.
    expect(originLabel('/invoices?tab=OVERDUE&q=0098&page=2')).toBe('Invoices & Payments');
    // Communications Review 3 R07: a communication opened from a list goes back to that list.
    expect(originLabel('/communications?tab=sent&q=Fake&page=2')).toBe('Sent History');
    expect(originLabel('/communications?tab=scheduled')).toBe('Scheduled');
    expect(originLabel('/communications')).toBe('Communications');
    expect(originLabel('/communications?tab=segments')).toBe('Communications');
  });
});

describe('the list view in the address', () => {
  const defaults = { period: 'THIS_MONTH', tab: 'ALL', q: '', page: '1' };

  it('reads each key it knows, as text, and nothing else', () => {
    expect(
      readListQuery({ tab: 'PAST_DUE', q: 'Fake', page: ['2', '3'], other: 'x' }, defaults),
    ).toEqual({ period: 'THIS_MONTH', tab: 'PAST_DUE', q: 'Fake', page: '1' });
  });

  it('writes only what differs from the defaults and keeps other parameters', () => {
    expect(
      mergeListQuery('?from=%2Fx&tab=OLD', { ...defaults, tab: 'ON_TRACK', q: 'Fake' }, defaults),
    ).toBe('?from=%2Fx&tab=ON_TRACK&q=Fake');
    expect(mergeListQuery('?tab=OLD', defaults, defaults)).toBe('');
  });

  it('reads a page number only when it is one', () => {
    expect(pageOf('3')).toBe(3);
    expect(pageOf('0')).toBe(1);
    expect(pageOf('x', 10)).toBe(10);
  });
});

describe('withSavedSeries (Bookkeeping Review 3, N05)', () => {
  const id = '0199c0f0-0a10-7000-8000-000000000001';
  it('names the saved series on the page Save returns to, keeping its query and hash', () => {
    expect(withSavedSeries('/bookkeeping/clients/abc?tab=overview', id)).toBe(
      `/bookkeeping/clients/abc?tab=overview&savedSeries=${id}`,
    );
    expect(withSavedSeries('/bookkeeping/clients/abc#tasks', id)).toBe(
      `/bookkeeping/clients/abc?savedSeries=${id}#tasks`,
    );
  });
  it('replaces a series named before', () => {
    expect(withSavedSeries('/x?savedSeries=old&tab=overview', id)).toBe(
      `/x?savedSeries=${id}&tab=overview`,
    );
  });
});
