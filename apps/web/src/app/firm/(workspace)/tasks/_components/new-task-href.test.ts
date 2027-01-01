import { describe, expect, it } from 'vitest';
import { recurringHref, relatedLinks, workspacePath } from './new-task-href';

// Review 2 (Bookkeeping N05): the recurring form keeps the client and engagement, and Related To
// opens the engagement's own workspace.

describe('recurringHref', () => {
  it('carries the client and engagement, or nothing', () => {
    expect(recurringHref('c1', 'e1')).toBe('/tasks/recurring/new?clientId=c1&engagementId=e1');
    expect(recurringHref('c1', '')).toBe('/tasks/recurring/new?clientId=c1');
    expect(recurringHref('', '')).toBe('/tasks/recurring/new');
  });
});

describe('workspacePath', () => {
  it('opens the bookkeeping, payroll or advisory workspace', () => {
    expect(workspacePath({ kind: 'BOOKKEEPING', id: 'w' })).toBe('/bookkeeping/clients/w');
    expect(workspacePath({ kind: 'PAYROLL', id: 'w' })).toBe('/payroll/clients/w');
    expect(workspacePath({ kind: 'ADVISORY', id: 'w' })).toBe('/business-advisory/clients/w');
  });

  it('is nothing for an engagement without a workspace', () => {
    expect(workspacePath(null)).toBeNull();
    expect(workspacePath(undefined)).toBeNull();
  });
});

// Tasks Review 3 R02 (lead's review of #1911): a task made on a tax return opens that exact return,
// never its engagement's record (the engagement's newest return). Synthetic ids only.
describe('relatedLinks', () => {
  const client = { id: 'c1' };
  const none = { taxPlan: null, deadline: null, relatedText: null };
  const href = (t: Parameters<typeof relatedLinks>[0], key: string) =>
    relatedLinks(t).find((l) => l.key === key)?.href;

  it('opens the exact tax return from the engagement too', () => {
    const t = {
      ...none,
      client,
      engagement: { id: 'e1', title: '2025 Tax Return', workspace: null },
      taxReturn: { id: 'r2024', name: 'Tax return 2024' },
    };
    expect(href(t, 'engagement')).toBe('/tax-returns/r2024');
    expect(href(t, 'taxReturn')).toBe('/tax-returns/r2024');
  });

  it('keeps a workspace engagement on its workspace, and any other on the client’s service', () => {
    const books = {
      id: 'e2',
      title: 'Bookkeeping',
      workspace: { kind: 'BOOKKEEPING' as const, id: 'w' },
    };
    expect(href({ ...none, client, engagement: books }, 'engagement')).toBe(
      '/bookkeeping/clients/w',
    );
    expect(
      href(
        { ...none, client, engagement: { id: 'e3', title: 'Advisory', workspace: null } },
        'engagement',
      ),
    ).toBe('/clients/c1/services?engagement=e3');
  });
});
