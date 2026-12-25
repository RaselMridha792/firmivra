// Invoices Review 3 R02, R08: what the invoice form just did, said once on the invoice page it
// returns to ("Changes saved. The client was not notified."). Kept for this tab only and for a
// few seconds, so the address stays the invoice's own and Back never repeats the message.

const KEY = 'firmivra:invoice-saved';
const FRESH_MS = 20_000;

export type InvoiceSaved =
  'only' | 'notified' | 'changes' | 'draft' | 'sent' | 'published' | 'scheduled';

export const INVOICE_SAVED_TEXT: Record<InvoiceSaved, string> = {
  only: 'Changes saved. The client was not notified.',
  notified: 'Changes saved. The updated invoice was sent to the client.',
  changes: 'Changes saved.',
  draft: 'Saved as a draft. Nothing went to the client.',
  sent: 'Sent to the client: an email and a notice in their portal.',
  published: 'Published to the client portal. No email was sent.',
  scheduled: 'Scheduled. Nothing goes to the client until the send day.',
};

/** Remembers what was done to the invoice, for the page that opens next. */
export function flashSaved(invoiceId: string, what: InvoiceSaved): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ invoiceId, what, at: Date.now() }));
  } catch {
    // No storage: the invoice page opens without the message.
  }
}

/** The message for this invoice when it was left a moment ago, else ''. Reading keeps it. */
export function savedText(invoiceId: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as {
      invoiceId?: string;
      what?: string;
      at?: number;
    } | null;
    if (!kept || kept.invoiceId !== invoiceId || Date.now() - (kept.at ?? 0) > FRESH_MS) return '';
    return INVOICE_SAVED_TEXT[kept.what as InvoiceSaved] ?? '';
  } catch {
    return '';
  }
}

/** Forgets it once the invoice page has shown it. */
export function clearSaved(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
