import type { CommunicationResults, ResultMetric } from '@firmivra/types';

/**
 * What the results say about delivery. A campaign whose provider has reported no delivery yet shows
 * how many were sent, never "0% delivered". `waiting`: not sent yet, or sent with no report yet.
 */
export function deliveryOf(
  r: Pick<CommunicationResults, 'metrics' | 'funnel'>,
): ResultMetric & { reported: boolean; label: 'Delivered' | 'Sent'; waiting: ResultMetric } {
  const { delivered, failed, pending, totalRecipients } = r.metrics;
  if (delivered.ratePercent !== null || totalRecipients === 0)
    return { reported: true, label: 'Delivered', ...delivered, waiting: pending };
  const of = (count: number) => ({
    count,
    ratePercent: Math.round((count / totalRecipients) * 1000) / 10,
  });
  const sent = r.funnel.find((f) => f.stage === 'SENT')?.count ?? 0;
  return {
    reported: false,
    label: 'Sent',
    ...of(sent),
    waiting: of(Math.max(0, totalRecipients - sent - failed.count)),
  };
}
