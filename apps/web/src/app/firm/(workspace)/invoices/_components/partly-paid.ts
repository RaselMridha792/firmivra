import type { InvoiceListItem } from '@firmivra/types';

type Figures = Pick<InvoiceListItem, 'status' | 'totalCents' | 'balanceDueCents' | 'dueState'>;

/**
 * Clients Review 3 R08: an open invoice whose due tag wins (Overdue, Due Today, Due Tomorrow)
 * still shows that part of it is paid, so a partly paid overdue invoice reads as both. Otherwise
 * Partially Paid is already the invoice's own tag.
 */
export const partlyPaidToo = (i: Figures): boolean =>
  i.status === 'OPEN' &&
  i.totalCents - i.balanceDueCents > 0 &&
  (i.dueState === 'OVERDUE' || i.dueState === 'DUE_TODAY' || i.dueState === 'DUE_TOMORROW');
