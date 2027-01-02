import type { TxClient } from '@firmivra/db';

/** What decides whether a client is new to the firm. */
export interface ClientHistory {
  paidInvoices: number;
  /** Real package orders that were not cancelled (a test order is only a record). */
  packageOrders: number;
  /** Engagements that are Active or Completed. */
  engagements: number;
}

/**
 * The lead's rule (Services & Pricing Review 3, Dec 23): a client is new to the firm when they
 * have no paid invoice, no earlier package order and no Active or Completed engagement in that
 * firm. A lead or a fresh sign-up has none of the three, so they are new.
 */
export const isNewFrom = (history: ClientHistory): boolean =>
  history.paidInvoices === 0 && history.packageOrders === 0 && history.engagements === 0;

/**
 * Whether the client is new to this firm now. The one place "new clients only" is decided:
 * package checkout and every promotion's eligibility read it. Call it before the order being
 * placed is written, so "earlier" never counts that order.
 */
export async function isNewClient(
  tx: TxClient,
  businessId: string,
  clientId: string,
): Promise<boolean> {
  const [paidInvoices, packageOrders, engagements] = await Promise.all([
    tx.invoice.count({ where: { businessId, clientId, status: 'PAID' } }),
    tx.packageOrder.count({
      // An order follows its invoice: cancelled with it, also before anyone opened the order again.
      where: {
        businessId,
        clientId,
        isTest: false,
        OR: [{ invoiceId: null }, { invoice: { status: { not: 'CANCELED' } } }],
      },
    }),
    tx.engagement.count({
      where: { businessId, clientId, status: { in: ['ACTIVE', 'COMPLETED'] } },
    }),
  ]);
  return isNewFrom({ paidInvoices, packageOrders, engagements });
}

export type ClientEligibility = 'ALL_CLIENTS' | 'NEW_CLIENTS' | 'EXISTING_CLIENTS';

/**
 * Why a client may not use something kept for new or for existing clients, or null when they
 * may. `isNew` unknown (a check with no client) refuses nothing.
 */
export function eligibilityMiss(
  eligibility: ClientEligibility | undefined,
  isNew: boolean | undefined,
): 'NEW_CLIENTS_ONLY' | 'EXISTING_CLIENTS_ONLY' | null {
  if (isNew === undefined || !eligibility || eligibility === 'ALL_CLIENTS') return null;
  if (eligibility === 'NEW_CLIENTS') return isNew ? null : 'NEW_CLIENTS_ONLY';
  return isNew ? 'EXISTING_CLIENTS_ONLY' : null;
}
