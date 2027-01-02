import type { PublicPlan, PublicPlansClient } from '@firmivra/types';
import { mockDelay } from '../lib/mock';

/**
 * Mock for GET /public/plans (FIR-70 H05): the six v72 plans as the seed writes them
 * (packages/db/src/platform-plans.ts), each with its cumulative feature lines. Synthetic.
 */
const LADDER: { plan: Omit<PublicPlan, 'features' | 'billingCycle'>; added: string[] }[] = [
  {
    plan: {
      code: 'SOLOFIRM',
      name: 'SoloFirm',
      priceCents: 5900,
      includedSeats: 1,
      maxSeats: 1,
      seatPriceCents: null,
      includedLocations: 1,
    },
    added: [
      'CRM and client records',
      'Basic client pipeline',
      'Calendar and appointments',
      'Tasks, reminders and follow-ups',
      'Client portal',
      'Document storage and management',
      'Email communication',
      'Templates',
      'Basic reporting',
      'Invoicing and payments',
    ],
  },
  {
    plan: {
      code: 'SOLOFIRM_PRO',
      name: 'SoloFirm Pro',
      priceCents: 8900,
      includedSeats: 1,
      maxSeats: 1,
      seatPriceCents: null,
      includedLocations: 1,
    },
    added: [
      'Automations and workflow tools',
      'Campaigns and marketing tools',
      'Custom service tabs',
      'Deeper reporting',
      'Integrations',
    ],
  },
  {
    plan: {
      code: 'DUOFIRM',
      name: 'DuoFirm',
      priceCents: 14900,
      includedSeats: 2,
      maxSeats: 2,
      seatPriceCents: null,
      includedLocations: 1,
    },
    added: [
      'Two-user controls and collaboration',
      'Full portal white-labeling',
      'Limited included AI assist',
      'Higher intake and signing allowances',
    ],
  },
  {
    plan: {
      code: 'TEAMFIRM',
      name: 'TeamFirm',
      priceCents: 19900,
      includedSeats: 5,
      maxSeats: 10,
      seatPriceCents: 3900,
      includedLocations: 1,
    },
    added: [
      'Staff management and role-based access',
      'Client and task assignment across team',
      'Shared firm workspaces and team calendars',
      'Firm-wide reports and team analytics',
    ],
  },
  {
    plan: {
      code: 'GROWFIRM',
      name: 'GrowFirm',
      priceCents: 49900,
      includedSeats: 15,
      maxSeats: 20,
      seatPriceCents: 3500,
      includedLocations: 1,
    },
    added: [
      'Advanced department and permission controls',
      'Approval workflows and expanded controls',
      'Higher automation and usage limits',
      'Enhanced AI assist and expanded integrations',
    ],
  },
  {
    plan: {
      code: 'SCALEFIRM',
      name: 'ScaleFirm',
      priceCents: 79900,
      includedSeats: 20,
      maxSeats: null,
      seatPriceCents: null,
      includedLocations: 1,
    },
    added: [
      'Multi-firm management',
      'Enterprise permissions and custom roles',
      'Higher or custom usage limits',
      'Dedicated account management and custom integrations',
    ],
  },
];

/** A spec's switch (sessionStorage 'firmivra-mock:team-plan-name'): TeamFirm renamed in Plans. */
const teamPlanName = () =>
  typeof window === 'undefined'
    ? null
    : window.sessionStorage.getItem('firmivra-mock:team-plan-name');

function plans(): PublicPlan[] {
  const features: string[] = [];
  return LADDER.map(({ plan, added }) => {
    features.push(...added);
    const name = (plan.code === 'TEAMFIRM' && teamPlanName()) || plan.name;
    return { ...plan, name, billingCycle: 'MONTHLY', features: [...features] };
  });
}

export function createPublicPlansMock(opts: { empty?: boolean } = {}): PublicPlansClient {
  return {
    list: async () => {
      await mockDelay();
      return opts.empty ? [] : plans();
    },
  };
}
