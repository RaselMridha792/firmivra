import type { PublicPlan } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { formatDollars, planCards } from './public-plans';

const plan = (over: Partial<PublicPlan>): PublicPlan => ({
  code: 'P',
  name: 'Plan',
  priceCents: 5900,
  billingCycle: 'MONTHLY',
  includedSeats: 1,
  maxSeats: 1,
  seatPriceCents: null,
  includedLocations: 1,
  features: [],
  ...over,
});

describe('formatDollars', () => {
  it('drops cents on whole dollars and keeps two places otherwise', () => {
    expect(formatDollars(5900)).toBe('$59');
    expect(formatDollars(1099)).toBe('$10.99');
    expect(formatDollars(120000)).toBe('$1,200');
    expect(formatDollars(0)).toBe('$0');
  });
});

describe('planCards', () => {
  const ladder = [
    plan({ code: 'A', name: 'SoloFirm', features: ['CRM', 'Portal'] }),
    plan({
      code: 'B',
      name: 'SoloFirm Pro',
      priceCents: 8900,
      features: ['CRM', 'Portal', 'Automations'],
    }),
    plan({
      code: 'C',
      name: 'TeamFirm',
      priceCents: 19900,
      includedSeats: 5,
      maxSeats: 10,
      seatPriceCents: 3900,
      features: ['CRM', 'Portal', 'Automations', 'Staff management'],
    }),
  ];

  it('the first plan lists all its features as core features', () => {
    const [first] = planCards(ladder);
    expect(first).toMatchObject({
      name: 'SoloFirm',
      price: '$59',
      period: '/ month',
      users: '1 user',
      extraUsers: null,
      inherits: 'Core features for your practice',
      added: ['CRM', 'Portal'],
    });
  });

  it('each later plan lists only what it adds to the one before', () => {
    const cards = planCards(ladder);
    expect(cards[1]?.inherits).toBe('Everything in SoloFirm, plus');
    expect(cards[1]?.added).toEqual(['Automations']);
    expect(cards[2]?.inherits).toBe('Everything in SoloFirm Pro, plus');
    expect(cards[2]?.added).toEqual(['Staff management']);
  });

  it('describes included and extra users from the plan limits', () => {
    const team = planCards(ladder)[2];
    expect(team?.users).toBe('5 included users');
    expect(team?.extraUsers).toBe('Extra users: $39 each / month beyond 5');
    expect(planCards([plan({ includedSeats: 2, maxSeats: 2 })])[0]?.users).toBe('2 users');
    expect(planCards([plan({ includedSeats: 20, maxSeats: null })])[0]?.users).toBe(
      '20 included users',
    );
  });

  it('shows a yearly period for an annual plan', () => {
    expect(planCards([plan({ billingCycle: 'ANNUAL' })])[0]?.period).toBe('/ year');
  });

  it('gives no cards for no plans', () => {
    expect(planCards([])).toEqual([]);
  });
});
