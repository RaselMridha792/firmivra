/**
 * Compliance Review 3 (firmivra-team #91), P18 / D05: the firm's lead times in mock mode, shared by
 * the Payroll and Compliance mocks and kept for the browser tab. A spec sets the tax payment half
 * with sessionStorage 'firmivra-mock:lead-times', since the setting policies API has no mock.
 */
export interface MockLeadTimes {
  payrollDays: number;
  taxPaymentDays: number;
  taxPaymentCutoff: string | null;
}

const KEY = 'firmivra-mock:lead-times';
const NONE: MockLeadTimes = { payrollDays: 0, taxPaymentDays: 0, taxPaymentCutoff: null };

export function mockLeadTimes(): MockLeadTimes {
  const saved = typeof window === 'undefined' ? null : sessionStorage.getItem(KEY);
  return saved ? { ...NONE, ...(JSON.parse(saved) as Partial<MockLeadTimes>) } : NONE;
}

export function saveMockLeadTimes(change: Partial<MockLeadTimes>): void {
  sessionStorage.setItem(KEY, JSON.stringify({ ...mockLeadTimes(), ...change }));
}
