// Services & Pricing Review 3 (the lead, Dec 23): the one "new client" rule. Synthetic data only.
import type { TxClient } from '@firmivra/db';
import { describe, expect, it } from 'vitest';
import { eligibilityMiss, isNewClient, isNewFrom } from '../../src/catalog/new-client.js';

const none = { paidInvoices: 0, packageOrders: 0, engagements: 0 };

describe('isNewFrom', () => {
  it('is new with no paid invoice, no package order and no Active or Completed engagement', () => {
    expect(isNewFrom(none)).toBe(true);
  });

  it('is not new with any one of the three', () => {
    expect(isNewFrom({ ...none, paidInvoices: 1 })).toBe(false);
    expect(isNewFrom({ ...none, packageOrders: 1 })).toBe(false);
    expect(isNewFrom({ ...none, engagements: 1 })).toBe(false);
  });
});

describe('isNewClient', () => {
  const businessId = '0199c0e0-0000-7000-8000-00000000000a';
  const clientId = '0199c0e0-0000-7000-8000-00000000000b';
  const txWith = (counts: typeof none) => {
    const asked: Record<string, unknown> = {};
    const table = (name: keyof typeof none) => ({
      count: (args: { where: unknown }) => {
        asked[name] = args.where;
        return Promise.resolve(counts[name]);
      },
    });
    const tx = {
      invoice: table('paidInvoices'),
      packageOrder: table('packageOrders'),
      engagement: table('engagements'),
    } as unknown as TxClient;
    return { tx, asked };
  };

  it('counts only this client in this firm: paid invoices, real orders, live engagements', async () => {
    const { tx, asked } = txWith(none);
    expect(await isNewClient(tx, businessId, clientId)).toBe(true);
    expect(asked).toEqual({
      paidInvoices: { businessId, clientId, status: 'PAID' },
      // A test order is only a record: it never makes a client an existing one. Nor does an order
      // whose invoice was cancelled.
      packageOrders: {
        businessId,
        clientId,
        isTest: false,
        OR: [{ invoiceId: null }, { invoice: { status: { not: 'CANCELED' } } }],
      },
      // A Pending (Begin Online, not yet accepted) or Cancelled engagement does not count.
      engagements: { businessId, clientId, status: { in: ['ACTIVE', 'COMPLETED'] } },
    });
  });

  it('is false once the client has any of them', async () => {
    for (const key of ['paidInvoices', 'packageOrders', 'engagements'] as const) {
      expect(await isNewClient(txWith({ ...none, [key]: 2 }).tx, businessId, clientId)).toBe(false);
    }
  });
});

describe('eligibilityMiss', () => {
  it('refuses a new-clients offer to anyone else, and an existing-clients one to a new client', () => {
    expect(eligibilityMiss('NEW_CLIENTS', true)).toBeNull();
    expect(eligibilityMiss('NEW_CLIENTS', false)).toBe('NEW_CLIENTS_ONLY');
    expect(eligibilityMiss('EXISTING_CLIENTS', false)).toBeNull();
    expect(eligibilityMiss('EXISTING_CLIENTS', true)).toBe('EXISTING_CLIENTS_ONLY');
    expect(eligibilityMiss('ALL_CLIENTS', false)).toBeNull();
  });

  it('refuses nothing when there is no client or no rule', () => {
    expect(eligibilityMiss('NEW_CLIENTS', undefined)).toBeNull();
    expect(eligibilityMiss(undefined, false)).toBeNull();
  });
});
