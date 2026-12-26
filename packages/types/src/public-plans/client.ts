import type { ApiRequest } from '../client.js';
import { type PublicPlan, PublicPlanList } from './schemas.js';

export function createPublicPlansClient(request: ApiRequest) {
  return {
    /** The active plans, cheapest first (display order). No sign-in needed. */
    list: async (): Promise<PublicPlan[]> => (await request(PublicPlanList, '/public/plans')).items,
  };
}

export type PublicPlansClient = ReturnType<typeof createPublicPlansClient>;
