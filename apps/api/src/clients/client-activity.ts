/**
 * Clients Review 3 R16: what a client's Activity is, beside the audit log.
 *
 * - Activity (the client's Activity tab, Recent Activity on the Overview, and the directory's
 *   Last Activity): the work done with or for the client. Messages, documents and requests,
 *   completed tasks, held appointments, invoices issued and paid, signed e-sign requests, notes,
 *   Bookkeeping Activity, the client's own recorded changes and each change to one of its services.
 *   Each entry says what happened, when and by whom, and opens its record. It never holds a
 *   message's body, a file's content or a tax ID.
 * - Audit log (Settings, for those who may read it): every action, including those that are not
 *   activity. Opening or listing a record, an export, revealing a tax ID, a sign-in. Those are
 *   never in Activity and never move Last Activity.
 *
 * Below: the audit actions of an engagement (one of the client's services) that are activity, with
 * their words. They are the actions the service's own history lists (engagements.service.ts),
 * plus a service the client requested and a pending service started.
 */
export const SERVICE_ACTIVITY: Readonly<Record<string, string>> = {
  'engagement.created': 'Service added',
  'engagement.requested': 'Service requested',
  'engagement.activated': 'Service started',
  'engagement.updated': 'Service updated',
  'engagement.paused': 'Service paused',
  'engagement.resumed': 'Service resumed',
  'engagement.billing_stopped': 'Service billing stopped',
  'engagement.billing_resumed': 'Service billing resumed',
  'engagement.completed': 'Service completed',
  'engagement.cancelled': 'Service cancelled',
  'engagement.reactivated': 'Service reactivated',
};
