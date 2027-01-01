'use client';

import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { useMessagesAllowed, useMyContact } from '../../../_components/my-contact';
import { usePortalTabs, usePortalTabsPending } from '../../../_components/portal-tabs';
import { usePortal } from '../../../../layout';
import { usePortalTimezone } from '../../../appointments/_components/shared';
import { ApiRequestError } from '@firmivra/types';
import { attentionItems, resolvedItems, todayIn } from './attention';

/**
 * Everything the client has to act on, from the portal's own lists (Home's Needs Your Attention
 * and the Pending Items page read the same queries, so both always show the same items). A part
 * the firm turned off adds nothing: it is not asked for at all (each switch is in its query key),
 * and a 403 MODULE_OFF from one switched off meanwhile is not an error (the lead's Dec 13 review:
 * a client with Appointments off saw "couldn't be loaded" on every visit).
 */
export function useAttention(slug: string) {
  const tabOn = usePortalTabs(slug);
  const invoicesOn = tabOn('invoices');
  const documentsOn = tabOn('documents');
  const intakeOn = tabOn('intake');
  const appointmentsOn = tabOn('appointments');
  const messagesOn = useMessagesAllowed(slug);
  // The switches above pick which lists are asked for: until they arrive the list isn't final.
  const tabsPending = usePortalTabsPending(slug);
  const contact = useMyContact(slug);
  // Client Portal Review 3 R16: today and each appointment's date in the zone the client sees
  // appointments in (their choice on Appointments, else this device's), the same on every page.
  const portal = usePortal();
  const { clientTimezone } = usePortalTimezone(slug, portal.timezone || undefined);
  const today = todayIn(clientTimezone);

  const invoices = useApiQuery(['portal-home', slug, 'invoices', invoicesOn], () =>
    invoicesOn ? api.myInvoices(slug).list() : Promise.resolve(null),
  );
  const requests = useApiQuery(['portal-home', slug, 'requests', documentsOn], () =>
    documentsOn ? api.myDocuments(slug).requests() : Promise.resolve([]),
  );
  const packets = useApiQuery(['portal-home', slug, 'packets', documentsOn], () =>
    documentsOn ? api.myDocuments(slug).packets() : Promise.resolve([]),
  );
  const intakes = useApiQuery(['portal-home', slug, 'intakes', intakeOn], () =>
    intakeOn ? api.myIntakes(slug).list() : Promise.resolve([]),
  );
  const appointments = useApiQuery(['portal-home', slug, 'appointments', appointmentsOn], () =>
    appointmentsOn ? api.myAppointments(slug).list({ when: 'upcoming' }) : Promise.resolve([]),
  );
  const threads = useApiQuery(['portal-home', slug, 'messages', messagesOn], () =>
    messagesOn ? api.myMessages(slug).list() : Promise.resolve(null),
  );
  // Payroll Review 3 Flow-N3: the same list (and key) as Home's card, so an answer updates both.
  const confirmations = useApiQuery(['my-payroll-confirmations', slug], () =>
    api.myPayrollConfirmations(slug).list(),
  );

  const queries = [invoices, requests, packets, intakes, appointments, threads, confirmations];
  const sources = {
    slug,
    invoices: invoices.data?.items ?? [],
    requests: requests.data ?? [],
    packets: packets.data ?? [],
    intakes: intakes.data ?? [],
    appointments: appointments.data ?? [],
    threads: threads.data?.items ?? [],
    confirmations: confirmations.data ?? [],
    timeZone: clientTimezone,
  };
  const items = attentionItems(sources, today);
  return {
    today,
    items,
    /** A list, or a switch that picks one, still on its way (aria-busy on both cards). */
    loading: tabsPending || contact.isPending || queries.some((q) => q.isPending),
    failed: queries.some((q) => q.isError && !switchedOff(q.error)),
    /** R01: the items whose action is done or closed, for View Items. */
    resolved: resolvedItems(sources),
    invoices,
    requests,
    packets,
    intakes,
    appointments,
    threads,
  };
}

/** A part the firm switched off while the page was open: nothing to show, not a failure. */
function switchedOff(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === 'MODULE_OFF';
}
