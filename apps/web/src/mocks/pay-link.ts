import {
  ApiRequestError,
  FirmSlug,
  InvoiceId,
  type MyInvoiceStatus,
  OpenPayLinkRequest,
  PAY_LINK_ERRORS,
  type PayLinkClient,
  PayLinkInvoice,
  parseInput,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { myInvoicesMock } from './invoices';
import { mockBusiness } from './me';

const token = (name: string) => `mock-pay-link-${name}-`.padEnd(43, '0');
/** The mock's live links (43 characters, as the API's); any other token has ended. */
const statusOf = (value: string): MyInvoiceStatus | null =>
  value === token('due')
    ? 'DUE_SOON'
    : value === token('paid')
      ? 'PAID'
      : value === token('canceled')
        ? 'CANCELED'
        : null;

/** Stands for the API's cookies, so a reload and Stripe's way back still open the invoice. */
const OPENED = 'firmivra-mock:pay-link';
const opened = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(OPENED) ?? '[]') as string[];
  } catch {
    return [];
  }
};

/** An in-memory `api.payLink(slug)` on the portal client's invoices (mocks/invoices.ts). */
export function payLinkMock(firmSlug: string): PayLinkClient {
  const invoices = myInvoicesMock(firmSlug);
  const invalid = () => new ApiRequestError(410, 'LINK_INVALID', PAY_LINK_ERRORS.LINK_INVALID);
  const read = async (id: string) =>
    PayLinkInvoice.parse({
      ...(await invoices.get(id)),
      linkExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
  const claimed = (invoiceId: string) => {
    const id = parseInput(InvoiceId, invoiceId);
    if (!opened().includes(id)) throw invalid();
    return id;
  };
  return {
    open: async (value) => {
      await mockDelay();
      const status = statusOf(parseInput(OpenPayLinkRequest, { token: value }).token);
      if (parseInput(FirmSlug, firmSlug) !== mockBusiness.slug || !status) throw invalid();
      const { items } = await invoices.list({ status });
      const invoice = items.find((i) => status !== 'DUE_SOON' || i.canPay);
      if (!invoice) throw invalid();
      sessionStorage.setItem(OPENED, JSON.stringify([...opened(), invoice.id]));
      return read(invoice.id);
    },
    get: async (invoiceId) => read(claimed(invoiceId)),
    pay: async (invoiceId, body = {}) => invoices.pay(claimed(invoiceId), body),
  };
}
