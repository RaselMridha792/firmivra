import type { MessageTemplateKind } from '@firmivra/types';

/**
 * Templates M01: where a kind of template is used by hand, for the kinds whose Use is a picker in
 * another module rather than a start of its own. The library and the editor offer "Open in
 * [module]" there, and say where in that module the template is chosen.
 */
export type TemplateHome = { module: string; href: string; where: string };

export const TEMPLATE_HOME: Partial<Record<MessageTemplateKind, TemplateHome>> = {
  APPOINTMENT: {
    module: 'Appointments',
    href: '/calendar/new',
    where: 'Schedule Appointment: Use a Template, next to Confirmation message.',
  },
  INVOICE_PAYMENT: {
    module: 'Invoices',
    href: '/invoices',
    where: 'An invoice: Message Client, or Use a Template next to Notes to Client.',
  },
  PORTAL_MESSAGE: {
    module: 'Messages',
    href: '/messages/new',
    where: 'New Message: Use a Template, on the Portal channel.',
  },
};

/** Recent Uses: a readable module name, never a raw entity type. */
const USED_IN_MODULE: Record<string, string> = {
  communication: 'Communications',
  outbound_message: 'Messages',
  message_thread: 'Messages',
  esign_request: 'Firm Sign',
  bookkeeping_period: 'Bookkeeping',
  task: 'Tasks',
};

export const usedInName = (module: string) =>
  USED_IN_MODULE[module] ?? module.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Recent Uses: the page of the record a template was used on, or null when that record has no
 * page of its own (an outbound message is read in its conversation). The page itself decides who
 * may open it.
 */
export function usedInHref(usedIn: { module: string; id: string | null } | null | undefined) {
  if (!usedIn?.id || !UUID.test(usedIn.id)) return null;
  switch (usedIn.module) {
    case 'communication':
      return `/communications/${usedIn.id}`;
    case 'message_thread':
      return `/messages?thread=${usedIn.id}`;
    case 'esign_request':
      return `/firm-sign/requests/${usedIn.id}`;
    default:
      return null;
  }
}
