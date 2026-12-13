'use client';

import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { useMessagesAllowed } from '../../../_components/my-contact';
import { usePortalTabs } from '../../../_components/portal-tabs';
import { usePortal } from '../../../../layout';
import { usePortalTimezone } from '../../../appointments/_components/shared';
import { attentionItems, todayIn } from './attention';

/**
 * Everything the client has to act on, from the portal's own lists (Home's Needs Your Attention
 * and the Pending Items page read the same queries, so both always show the same items). A part
 * the firm turned off adds nothing.
 */
export function useAttention(slug: string) {
  const tabOn = usePortalTabs(slug);
  const invoicesOn = tabOn('invoices');
  const documentsOn = tabOn('documents');
  const intakeOn = tabOn('intake');
  const messagesOn = useMessagesAllowed(slug);
  // Client Portal Review 3 R16: today and each appointment's date in the zone the client sees
  // appointments in (their choice on Appointments, else this device's), the same on every page.
  const portal = usePortal();
  const { clientTimezone } = usePortalTimezone(slug, portal.timezone || undefined);
  const today = todayIn(clientTimezone);

  const invoices = useApiQuery(['portal-home', slug, 'invoices'], () =>
    invoicesOn ? api.myInvoices(slug).list() : Promise.resolve(null),
  );
  const requests = useApiQuery(['portal-home', slug, 'requests'], () =>
    documentsOn ? api.myDocuments(slug).requests() : Promise.resolve([]),
  );
  const packets = useApiQuery(['portal-home', slug, 'packets'], () =>
    documentsOn ? api.myDocuments(slug).packets() : Promise.resolve([]),
  );
  const intakes = useApiQuery(['portal-home', slug, 'intakes'], () =>
    intakeOn ? api.myIntakes(slug).list() : Promise.resolve([]),
  );
  const appointments = useApiQuery(['portal-home', slug, 'appointments'], () =>
    api.myAppointments(slug).list({ when: 'upcoming' }),
  );
  const threads = useApiQuery(['portal-home', slug, 'messages'], () =>
    messagesOn ? api.myMessages(slug).list() : Promise.resolve(null),
  );
  // Payroll Review 3 Flow-N3: the same list (and key) as Home's card, so an answer updates both.
  const confirmations = useApiQuery(['my-payroll-confirmations', slug], () =>
    api.myPayrollConfirmations(slug).list(),
  );

  const queries = [invoices, requests, packets, intakes, appointments, threads, confirmations];
  const items = attentionItems(
    {
      slug,
      invoices: invoices.data?.items ?? [],
      requests: requests.data ?? [],
      packets: packets.data ?? [],
      intakes: intakes.data ?? [],
      appointments: appointments.data ?? [],
      threads: threads.data?.items ?? [],
      confirmations: confirmations.data ?? [],
      timeZone: clientTimezone,
    },
    today,
  );
  return {
    today,
    items,
    loading: queries.some((q) => q.isPending),
    failed: queries.some((q) => q.isError),
    invoices,
    requests,
    packets,
    intakes,
    appointments,
    threads,
  };
}
