import type { ClientFiscalYear, MyFiscalYearClient } from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { nextFiscalYear } from './compliance-base';

// Compliance Review 3, D02: `api.myFiscalYear(slug)` in mock mode, one record per firm, so a save
// stays. The signed-in mock client is a business with a liability recorded for last year.
let store: Map<string, ClientFiscalYear> | undefined;

function seed(): ClientFiscalYear {
  return {
    clientId: '0199b6a1-0000-7000-8000-000000000002',
    fiscalYearEndMonth: 6,
    fiscalYearEndDay: 30,
    priorYearTaxYear: new Date().getUTCFullYear() - 1,
    hasPriorYearLiability: true,
    updatedAt: null,
  };
}

export function myFiscalYearMock(firmSlug: string): MyFiscalYearClient {
  const firms = () => (store ??= new Map<string, ClientFiscalYear>());
  const mine = () => {
    const saved = firms().get(firmSlug) ?? seed();
    firms().set(firmSlug, saved);
    return saved;
  };
  return {
    get: async () => {
      await mockDelay();
      return structuredClone(mine());
    },
    update: async (body) => {
      await mockDelay();
      const next = nextFiscalYear(mine(), body);
      firms().set(firmSlug, next);
      return structuredClone(next);
    },
  };
}
