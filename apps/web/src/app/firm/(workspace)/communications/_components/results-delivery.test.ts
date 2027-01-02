import { describe, expect, it } from 'vitest';
import { deliveryOf } from './results-delivery';

const metric = (count: number, ratePercent: number | null) => ({ count, ratePercent });
const results = (delivered: { count: number; ratePercent: number | null }) => ({
  metrics: {
    totalRecipients: 100,
    delivered,
    opened: metric(0, null),
    clicked: metric(0, null),
    failed: metric(1, 1),
    pending: metric(99, 99),
    unsubscribed: metric(0, 0),
  },
  funnel: [
    { stage: 'SENT' as const, count: 99 },
    { stage: 'DELIVERED' as const, count: delivered.count },
  ],
});

describe('the delivery card of a campaign', () => {
  it('shows Sent, never 0% delivered, while no delivery was reported back', () => {
    expect(deliveryOf(results(metric(0, null)))).toEqual({
      reported: false,
      label: 'Sent',
      count: 99,
      ratePercent: 99,
      waiting: { count: 0, ratePercent: 0 },
    });
  });

  it('shows Delivered once the provider reports it', () => {
    expect(deliveryOf(results(metric(80, 80)))).toEqual({
      reported: true,
      label: 'Delivered',
      count: 80,
      ratePercent: 80,
      waiting: { count: 99, ratePercent: 99 },
    });
  });
});
