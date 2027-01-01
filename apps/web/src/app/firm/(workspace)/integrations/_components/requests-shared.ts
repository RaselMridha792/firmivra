import { INTEGRATION_REQUEST_REQUESTER_LABELS, integrationRequestReference } from '@firmivra/types';

// I-UA03 (Integrations Review Two): a firm's integration request has a reference it can quote, a
// date and a status, here and on the Requests list (I-UA02). The labels and the reference are the
// contract's (packages/types), so the Super Admin's Integration Requests show the same words and
// find the same request by its reference (Integrations Review 3, B02). Octavia (Dec 24): the firm
// sees Submitted, Under Review, then Available or Unavailable (the Super Admin's own steps, Planned
// and In development, read as Under Review here).

export const REQUEST_STATUS_LABELS = INTEGRATION_REQUEST_REQUESTER_LABELS;

/** The reference a firm quotes for a request: "IR-" and the first eight characters of its id. */
export const requestReference = integrationRequestReference;

const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

/** "Nov 18, 2026": the day a request was sent or last changed. */
export function requestDay(value: string): string {
  return day.format(new Date(value));
}
