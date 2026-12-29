import type { LegalDocumentText } from './legal-document';

/**
 * Firmivra's Refund Policy (FIR-70 H14): the website design's text, word for word, as a draft
 * until Octavia sends the final policy (the docx goes to docs/specs/ and replaces this text).
 * The contact lines come from lib/company.ts.
 */
export const REFUND_POLICY: LegalDocumentText = {
  title: 'Refund Policy',
  subtitle: 'Refunds, subscription cancellations and payments to Firmivra.',
  effective: 'Draft, not yet in effect',
  updated: 'December 27, 2026',
  sections: [
    {
      id: 'fees-and-terms',
      title: '1. Firmivra fees and applicable terms',
      blocks: [
        {
          kind: 'note',
          text: 'Draft: this text is from the website design and will be replaced by the final Refund Policy.',
        },
        {
          kind: 'paragraph',
          text: 'This policy addresses fees paid directly to Firmivra Corporation for its Services. The applicable Order Form, subscription page, or Business Account Agreement sets the relevant commercial terms. If there is a conflict with the Terms of Service, the Order Form controls commercial terms unless expressly stated otherwise.',
        },
      ],
    },
    {
      id: 'first-purchase-refund-window',
      title: '2. First purchase refund window',
      blocks: [
        {
          kind: 'paragraph',
          text: 'Refunds are available within seven days after the first purchase. This window covers subscriptions, separately purchased add-ons, and credits. Eligible purchases are refunded on a prorated basis. This voluntary window does not apply to renewal charges.',
        },
        {
          kind: 'paragraph',
          text: 'For first monthly and annual subscription purchases, the refund equals the amount actually paid for the purchased subscription term multiplied by unused days, divided by the total days in that term. This deducts the used-day portion of the amount paid and uses the actual purchased term, not a fixed 30-day month or 365-day year.',
        },
        {
          kind: 'paragraph',
          text: 'For credits and usage-based add-ons, the refund is the unused portion of the amount paid after deducting consumed usage.',
        },
      ],
    },
    {
      id: 'paid-terms-and-legal-rights',
      title: '3. Paid terms and legal rights',
      blocks: [
        {
          kind: 'paragraph',
          text: 'The current paid monthly or annual term is non-refundable, including unused periods, except for the first-purchase refund window above, where required by law, or where the applicable Order Form or express written terms provide otherwise. Nothing in this policy limits rights or remedies that cannot lawfully be excluded or restricted.',
        },
      ],
    },
    {
      id: 'renewals-and-cancellation',
      title: '4. Renewals and subscription cancellation',
      blocks: [
        {
          kind: 'paragraph',
          text: 'After the seven-day first-purchase refund window, cancellation takes effect at the end of the current paid monthly or annual term and stops the next renewal. The remaining paid term is not refunded except under the exceptions above. Disclosed renewal terms and legally required notices apply. The applicable Order Form or Business Account Agreement governs the remaining cancellation mechanics.',
        },
      ],
    },
    {
      id: 'payments-to-a-firm-customer',
      title: '5. Payments to a Firm Customer',
      blocks: [
        {
          kind: 'paragraph',
          text: 'A Firm Customer is responsible for its professional-service invoices, refunds, cancellations, and client-payment disputes under its own agreements and policies. Firmivra provides the software workflow and may facilitate payment-processor actions. Refunds or voids must follow the approved workflow or provider and remain linked to the original invoice and payment history.',
        },
        {
          kind: 'paragraph',
          text: 'Deactivating a client portal account does not automatically cancel an underlying professional service or recurring billing arrangement unless the applicable Firm has expressly configured and legally authorized that behavior.',
        },
      ],
    },
    {
      id: 'refund-inquiries',
      title: '6. Refund inquiries',
      blocks: [
        { kind: 'paragraph', text: 'Contact Firmivra with refund inquiries.' },
        { kind: 'contact' },
      ],
    },
  ],
};
