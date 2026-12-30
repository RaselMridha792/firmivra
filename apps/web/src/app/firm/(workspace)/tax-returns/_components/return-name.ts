import type { TaxReturnDetail } from '@firmivra/types';

/**
 * A return as the client knows it: "Personal Tax Return", or "Q2 Estimated Tax". Never the list's
 * own groups ("Prior Year Return"), which mean nothing to a client.
 */
export const clientReturnName = (r: Pick<TaxReturnDetail, 'filingType' | 'quarter'>): string =>
  r.quarter
    ? `Q${r.quarter} Estimated Tax`
    : r.filingType === 'BUSINESS'
      ? 'Business Tax Return'
      : 'Personal Tax Return';
