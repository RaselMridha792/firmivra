import type { ClientOverviewSummary, ClientService } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { attentionItems, currentService } from './client-header-parts';

const svc = (n: number, name: string, status: ClientService['status']): ClientService => ({
  id: `0199b6a2-0000-7000-8000-${String(n).padStart(12, '0')}`,
  service: {
    id: `0199b6a2-0000-7000-9000-${String(n).padStart(12, '0')}`,
    name,
    kind: 'BOOKKEEPING',
  },
  title: `${name} (fake)`,
  status,
  since: '2026-12-01T10:00:00.000Z',
  periodStart: null,
  periodEnd: null,
  assignedTo: null,
  workspace: null,
});

describe('currentService (Clients Review 3 R21)', () => {
  it('names the newest active service, with how many others are open', () => {
    expect(
      currentService([
        svc(1, 'Tax Planning', 'PENDING'),
        svc(2, 'Bookkeeping', 'ACTIVE'),
        svc(3, 'Personal Tax', 'ACTIVE'),
        svc(4, 'Payroll', 'COMPLETED'),
      ]),
    ).toBe('Bookkeeping +2');
  });

  it('falls back to a requested service, and is null when nothing is open', () => {
    expect(currentService([svc(1, 'Tax Planning', 'PENDING')])).toBe('Tax Planning (requested)');
    expect(currentService([svc(1, 'Payroll', 'COMPLETED')])).toBeNull();
    expect(currentService(undefined)).toBeNull();
  });
});

describe('attentionItems (Clients Review 3 R21)', () => {
  const summary = (over: Partial<ClientOverviewSummary>): ClientOverviewSummary =>
    ({
      balanceDueCents: 0,
      openInvoices: 0,
      missingDocuments: 0,
      unreadMessages: 0,
      openIntakeForms: 0,
      activeServices: 0,
      nextAppointment: null,
      timeZone: 'America/New_York',
      ...over,
    }) as ClientOverviewSummary;

  it('lists only what needs doing, each opening the place it counts', () => {
    const items = attentionItems(
      summary({ balanceDueCents: 125_000, missingDocuments: 1, openIntakeForms: 2 }),
      'c1',
    );
    expect(items.map((i) => [i.text, i.href])).toEqual([
      ['$1,250.00 due', '/clients/c1/invoices'],
      ['1 missing document', '/clients/c1/documents?requests=open#document-requests'],
      ['2 open intake forms', '/clients/c1/intake-forms'],
    ]);
  });

  it('is empty when all is clear', () => {
    expect(attentionItems(summary({ activeServices: 3 }), 'c1')).toEqual([]);
  });
});
