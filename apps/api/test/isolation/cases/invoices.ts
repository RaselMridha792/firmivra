// Invoices to a client: the firm's invoice routes, refunds and check or cash payments, and the
// portal's own invoices and Pay Now.
import { randomUUID } from 'node:crypto';
import type { CaseModule, SeedContext } from '../world.js';

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const ref = () => randomUUID().replace(/-/g, '');
/** A body id the test fills in (bodyIds); any uuid passes validation until then. */
const PLACEHOLDER = randomUUID();

async function openInvoice({ tx, businessId, get }: SeedContext): Promise<string> {
  const row = await tx.invoice.create({
    data: {
      businessId,
      clientId: await get('client'),
      number: `ISO-${randomUUID().slice(0, 8)}`,
      dueOn: new Date(`${day(30)}T00:00:00.000Z`),
    },
  });
  await tx.invoiceLine.create({
    data: { businessId, invoiceId: row.id, description: 'Fake service', unitAmountCents: 10_000 },
  });
  await tx.invoice.update({
    where: { id: row.id },
    data: { status: 'OPEN', issuedAt: new Date() },
  });
  return row.id;
}

export const records: CaseModule['records'] = {
  /** A draft invoice to client X. */
  invoice: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.invoice.create({
        data: {
          businessId,
          clientId: await get('client'),
          number: `ISO-${randomUUID().slice(0, 8)}`,
        },
      });
      return row.id;
    },
  },
  /** IP-F10: a draft never sent to client X, archived, deleted (archived) and restored. */
  archivableInvoice: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.invoice.create({
        data: {
          businessId,
          clientId: await get('client'),
          number: `ISO-${randomUUID().slice(0, 8)}`,
        },
      });
      return row.id;
    },
  },
  /** IP-F18: an active monthly recurring invoice to client X (one invoice made, the next in a month). */
  recurringInvoice: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.recurringInvoice.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: 'Fake monthly bookkeeping',
          frequency: 'MONTHLY',
          startOn: new Date(`${day(0)}T00:00:00Z`),
          nextSendOn: new Date(`${day(30)}T00:00:00Z`),
          occurrences: 1,
          status: 'ACTIVE',
          lines: {
            create: { description: 'Fake service', unitAmountCents: 5_000 },
          },
        },
      });
      return row.id;
    },
  },
  /** An open invoice of 100.00 to client X, sent today. */
  openInvoice: { clientPrivate: true, create: openInvoice },
  /** Another one, for the checkout below (cash cannot be recorded while a checkout is open). */
  checkoutInvoice: { clientPrivate: true, create: openInvoice },
  /** A Pay Now checkout the client opened on its own open invoice and left (PENDING). */
  payment: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      // A payment needs the firm's own account taking charges when it starts; the account is
      // turned off again after, so Pay Now below still answers 409.
      const account = {
        chargesEnabled: true,
        detailsSubmitted: true,
        onboardingStatus: 'RESTRICTED',
      } as const;
      // Upsert: each test seeds its records again in the same firm.
      const { accountId } = await tx.stripeAccount.upsert({
        where: { businessId },
        create: { businessId, accountId: `acct_iso${ref().slice(0, 12)}`, ...account },
        update: account,
      });
      const row = await tx.payment.create({
        data: {
          businessId,
          invoiceId: await get('checkoutInvoice'),
          amountCents: 10_000,
          currency: 'usd',
          processorRef: `cs_test_${ref()}`,
          accountId,
        },
      });
      await tx.stripeAccount.update({
        where: { businessId },
        data: { chargesEnabled: false, onboardingStatus: 'RESTRICTED' },
      });
      return row.id;
    },
  },
  /** 10.00 in cash on the open invoice, recorded by firm P's Owner. */
  offlinePayment: {
    clientPrivate: true,
    async create({ tx, businessId, get, owner }) {
      // Only the acting Owner or Admin records one: act as the Owner for this insert only.
      const actAs = (id: string) =>
        tx.$queryRaw`SELECT set_config('app.current_actor_id', ${id}, true)`;
      await actAs(owner.id);
      const row = await tx.offlinePayment.create({
        data: {
          businessId,
          invoiceId: await get('openInvoice'),
          method: 'CASH',
          amountCents: 1_000,
          currency: 'usd',
          receivedOn: new Date(`${day(-3)}T00:00:00.000Z`),
          idempotencyKey: randomUUID(),
          recordedByUserId: owner.id,
        },
      });
      await actAs('');
      return row.id;
    },
  },
};

export const cases: CaseModule['cases'] = {
  'POST /api/v1/business/invoices': {
    params: {},
    // IP-F03: the tax rate, Assigned Staff, template and attached files are the firm's own too.
    bodyIds: {
      clientId: 'client',
      engagementId: 'engagement',
      // I-N01: a catalog service for the header (the firm's own, active).
      serviceId: 'catalogService',
      taxRateId: 'invoiceTaxRate',
      assignedUserId: 'staffUser',
      templateId: 'invoiceTemplate',
      documentIds: 'document',
      // Invoices Review 3 R03: the package or plan a line bills is the firm's own too.
      'lines.packageId': 'catalogPackage',
    },
    body: {
      lines: [{ description: 'Fake service', unitAmountCents: 5_000, packageId: PLACEHOLDER }],
      dueOn: day(20),
    },
  },
  // Invoices Review 3 R10: the billing work queue reads the firm's own invoices only.
  'GET /api/v1/business/invoices/work-queue': { params: {} },
  'GET /api/v1/business/invoices/:id': { params: { id: 'invoice' } },
  'PUT /api/v1/business/invoices/:id': {
    params: { id: 'invoice' },
    bodyIds: {
      engagementId: 'engagement',
      // I-N01: a catalog service for the header (the firm's own, active).
      serviceId: 'catalogService',
      taxRateId: 'invoiceTaxRate',
      assignedUserId: 'staffUser',
      templateId: 'invoiceTemplate',
      documentIds: 'document',
      'lines.packageId': 'catalogPackage',
    },
    // I-N06: a reason (needed once it is scheduled or sent; a draft takes it too).
    body: {
      lines: [{ description: 'Fake service', unitAmountCents: 5_000, packageId: PLACEHOLDER }],
      dueOn: day(20),
      reason: 'Fake correction',
    },
  },
  // Found, but a draft with no lines has nothing to pay.
  'POST /api/v1/business/invoices/:id/send': { params: { id: 'invoice' }, expect: 409 },
  // IP-F18: a recurring invoice's page and its management.
  'GET /api/v1/business/invoices/recurring/:id': { params: { id: 'recurringInvoice' } },
  'PATCH /api/v1/business/invoices/recurring/:id': {
    params: { id: 'recurringInvoice' },
    body: { autoSend: true },
  },
  'POST /api/v1/business/invoices/recurring/:id/pause': {
    params: { id: 'recurringInvoice' },
    body: {},
  },
  // Found, but an active one cannot resume.
  'POST /api/v1/business/invoices/recurring/:id/resume': {
    params: { id: 'recurringInvoice' },
    body: {},
    expect: 409,
  },
  // Makes the next period's invoice now and sends it.
  'POST /api/v1/business/invoices/recurring/:id/send-now': {
    params: { id: 'recurringInvoice' },
    body: {},
  },
  'POST /api/v1/business/invoices/recurring/:id/end': {
    params: { id: 'recurringInvoice' },
    body: {},
  },
  // IP-F10: an open invoice with a balance goes to its client again.
  'POST /api/v1/business/invoices/:id/resend': { params: { id: 'openInvoice' }, body: {} },
  // Client Portal Review 3 R10: turns off the invoice's emailed View or Pay links.
  'POST /api/v1/business/invoices/:id/pay-links/revoke': {
    params: { id: 'openInvoice' },
    body: {},
  },
  // IP-F10: archived, never deleted.
  'POST /api/v1/business/invoices/:id/archive': { params: { id: 'archivableInvoice' }, body: {} },
  'DELETE /api/v1/business/invoices/:id': { params: { id: 'archivableInvoice' } },
  'POST /api/v1/business/invoices/:id/restore': { params: { id: 'archivableInvoice' }, body: {} },
  'POST /api/v1/business/invoices/:id/cancel': {
    params: { id: 'invoice' },
    body: { reason: 'Billed by mistake' },
  },
  // IP-F09: an invoice's history (notes, logged activity) and its PDF (the suite has no file
  // store, so found and then 503, as the intake PDF).
  'GET /api/v1/business/invoices/:id/history': { params: { id: 'invoice' } },
  // Invoices Review 3 R07: the invoice's activity timeline (sends, reminders, receipts).
  'GET /api/v1/business/invoices/:id/timeline': { params: { id: 'invoice' } },
  'POST /api/v1/business/invoices/:id/history': {
    params: { id: 'invoice' },
    body: { type: 'NOTE', body: 'Fake note' },
  },
  'GET /api/v1/business/invoices/:id/pdf': { params: { id: 'openInvoice' }, expect: 503 },
  // IP-F08: an open invoice's due date, later (not yet dispatched, so no reason is needed).
  'POST /api/v1/business/invoices/:id/correct': {
    params: { id: 'openInvoice' },
    body: { dueOn: day(40) },
  },
  // Found, but a checkout that is not paid is not refundable.
  'POST /api/v1/business/invoices/:id/payments/:paymentId/refunds': {
    params: { id: 'checkoutInvoice', paymentId: 'payment' },
    body: () => ({ amountCents: 100, idempotencyKey: randomUUID() }),
    expect: 409,
  },
  'POST /api/v1/business/invoices/:id/offline-payments': {
    params: { id: 'openInvoice' },
    // IP-F12: Deposit To is one of the firm's own accounts.
    bodyIds: { depositAccountId: 'depositAccount' },
    body: () => ({
      method: 'CASH',
      amountCents: 1_000,
      receivedOn: day(-3),
      idempotencyKey: randomUUID(),
    }),
  },
  'POST /api/v1/business/invoices/:id/offline-payments/:offlinePaymentId/void': {
    params: { id: 'openInvoice', offlinePaymentId: 'offlinePayment' },
    body: { reason: 'Recorded by mistake' },
  },
  // IP-F12: a receipt for one of the invoice's own payments (the Stripe one is still pending).
  'POST /api/v1/business/invoices/:id/payments/:paymentId/receipts': {
    params: { id: 'checkoutInvoice', paymentId: 'payment' },
    expect: 409,
  },
  'POST /api/v1/business/invoices/:id/offline-payments/:offlinePaymentId/receipts': {
    params: { id: 'openInvoice', offlinePaymentId: 'offlinePayment' },
  },
  'GET /api/v1/portal/:firmSlug/me/invoices/:id': { params: { id: 'openInvoice' } },
  // R10: the portal's Download PDF; found, then the test's file store is not set up (as the firm's).
  'GET /api/v1/portal/:firmSlug/me/invoices/:id/pdf': {
    params: { id: 'openInvoice' },
    expect: 503,
  },
  // Invoices Review 3 R09: Download Receipt for one of the invoice's recorded payments; found,
  // then the test's file store is not set up (as the invoice's PDF).
  'GET /api/v1/portal/:firmSlug/me/invoices/:id/receipts/:paymentId/pdf': {
    params: { id: 'openInvoice', paymentId: 'offlinePayment' },
    expect: 503,
  },
  // Found, but firm P has no Stripe account that takes charges.
  'POST /api/v1/portal/:firmSlug/me/invoices/:id/checkout': {
    params: { id: 'openInvoice' },
    body: {},
    expect: 409,
  },
};
