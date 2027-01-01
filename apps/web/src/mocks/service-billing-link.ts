// Payroll Review 3 F13 (mock only): a mock Payroll service is billed by the mock's monthly recurring
// invoice, and Stop Future Billing on that service shows on the recurring invoice's page, as the API
// links them (Engagement.billingSchedule, RecurringInvoiceDetail.billingStop). Kept apart so the
// engagements and invoices mocks need not import each other.

/** The mock's active monthly recurring invoice (mocks/invoices.ts). */
export const MOCK_BILLING_SCHEDULE_ID = '0199c3b0-0000-7000-8000-000000000001';

type BillingStop = { engagementId: string; service: string; stopsOn: string };
let stops: Map<string, BillingStop> | null = null;
/** Per recurring invoice: the stopped service and the day its billing stops (made on first use). */
export function mockBillingStops(): Map<string, BillingStop> {
  stops ??= new Map();
  return stops;
}
