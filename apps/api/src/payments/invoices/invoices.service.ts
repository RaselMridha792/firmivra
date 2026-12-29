import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_INVOICE_PREFIX,
  INVOICE_ERRORS,
  invoiceNumber,
  invoiceTotals,
  PaymentMethodKey,
  paymentTermDays,
  type RecurrenceRule,
  recurringPeriodOn,
  STANDARD_PAYMENT_TERMS,
  type RevokedPayLinks,
} from '@firmivra/types';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  AddInvoiceHistoryRequest,
  CancelInvoiceRequest,
  CorrectInvoiceRequest,
  CreateInvoiceRequest,
  Invoice,
  InvoiceHistory,
  InvoiceHistoryItem,
  InvoiceTimeline,
  InvoiceList,
  InvoiceWorkQueue,
  InvoicePdfLink,
  ListPaymentsQuery,
  PaymentPage,
  PaymentRow,
  RecurringInvoiceList,
  ListInvoicesQuery,
  PaymentMethodsSummary,
  UpdateInvoiceRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../../audit/audit.service.js';
import {
  type ClientsActor,
  decodeCursor,
  encodeCursor,
  likeEscape,
} from '../../clients/clients.service.js';
import { DATABASE } from '../../database/database.module.js';
import { isUniqueViolation } from '../../workspaces/common.js';
import {
  CHECKOUT_LIMITS,
  expireCheckout,
  lockInvoice,
  oneAtATime,
  openCheckouts,
  paymentInProgress,
  providerUnavailable,
  withStripeHold,
} from '../checkout/checkout-sessions.js';
import { STRIPE_GATEWAY, type StripeGateway } from '../stripe/stripe-gateway.js';
import { requestedEngagement } from '../../engagements/requested-engagement.js';
import { REPORT_FILES, type ReportFiles } from '../../reports/report-files.js';
import { checkDraftExtras, linePackages, writeAttachments } from './invoice-extras.js';
import { invoiceTimeline, SEND_EVENT_TYPES } from './invoice-timeline.js';
import { invoiceWorkQueue } from './invoice-work-queue.js';
import { InvoiceNotices } from './invoice-notices.js';
import { revokePayLinks } from '../pay-link/pay-links.js';
import {
  INVOICE_LOGO_READER,
  type InvoiceLogoReader,
  pdfLogoKeys,
  readPdfLogo,
} from './invoice-logo.js';
import { invoicePdfLink } from './invoice-pdf-link.js';
import {
  checkRecurrence,
  endDraftRecurrence,
  inStartedSchedule,
  startRecurrence,
  syncDraftRecurrence,
} from './invoice-recurrence.js';
import {
  conflict,
  dateIn,
  defaultMemo,
  day,
  firmToday,
  holdsMoney,
  type InvoiceRow,
  invoiceSelect,
  money,
  notFound,
  paymentsEnabled,
  stripeReady,
  processing,
  toDate,
  dispatchTimes,
  invoiceOf,
  toListItem,
} from './invoice-view.js';

/** I-N06: an amount in the history's words, "$1,250.00". */
const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

/** I-N06: what a correction changed, in amounts, ids and dates only (for the audit). */
function changesOf(before: InvoiceRow, after: InvoiceRow) {
  const pairs: [string, unknown, unknown][] = [
    ['totalCents', before.totalCents, after.totalCents],
    ['subtotalCents', before.subtotalCents, after.subtotalCents],
    ['discountCents', before.discountCents, after.discountCents],
    ['taxCents', before.taxCents, after.taxCents],
    ['taxRateId', before.taxRateId, after.taxRateId],
    ['engagementId', before.engagement?.id ?? null, after.engagement?.id ?? null],
    ['dueOn', day(before.dueOn), day(after.dueOn)],
    ['lines', before.lines.length, after.lines.length],
  ];
  return Object.fromEntries(
    pairs.filter(([, from, to]) => from !== to).map(([key, from, to]) => [key, { from, to }]),
  );
}

/** I-N06: the history line of a correction: the total before and after, and the reason. */
function editedText(
  before: InvoiceRow,
  after: InvoiceRow,
  reason: string,
  /** Invoices Review 3 R02: a sent invoice's history says whether the client was told. */
  notified?: boolean,
): string {
  const total =
    before.totalCents === after.totalCents
      ? ''
      : ` (total ${usd(before.totalCents)} to ${usd(after.totalCents)})`;
  const told =
    notified === undefined
      ? ''
      : notified
        ? ' (saved and sent to the client)'
        : ' (saved only, client not notified)';
  return `Invoice edited${total}: ${reason}${told}`;
}

type ListQuery = z.output<typeof ListInvoicesQuery>;
type CreateBody = z.output<typeof CreateInvoiceRequest>;
type DraftBody = z.output<typeof UpdateInvoiceRequest>;

export const archived = () => conflict('CLIENT_ARCHIVED', 'Restore the client first');
/** IP-F10: an archived invoice changes only once restored. */
const invoiceArchived = () => conflict('INVOICE_ARCHIVED', 'Restore this invoice first');
const zeroTotal = () => conflict('ZERO_TOTAL', 'There is nothing to pay on this invoice');
export const notDraft = () => conflict('NOT_DRAFT', 'Only a draft can be changed');

/** `YYYY-MM-DD` as MM/DD/YYYY, the way the firm screens write dates. */
const usDay = (on: string) => `${on.slice(5, 7)}/${on.slice(8, 10)}/${on.slice(0, 4)}`;

/**
 * Payroll Review 3 F13: the day the service a recurring invoice bills stops being billed (its
 * Stop Future Billing in Service & Billing), or null while it is billed (or none is linked).
 */
export async function billingStopOf(
  tx: TxClient,
  businessId: string,
  engagementId: string | null,
): Promise<string | null> {
  if (!engagementId) return null;
  const e = await tx.engagement.findFirst({
    where: { businessId, id: engagementId },
    select: { stopFutureBilling: true, billingStopsOn: true },
  });
  return e?.stopFutureBilling ? day(e.billingStopsOn) : null;
}

const DAY = 86_400_000;

const historySelect = {
  id: true,
  type: true,
  body: true,
  createdAt: true,
  actor: { select: { userId: true, user: { select: { name: true } } } },
} as const;
const toHistoryItem = (r: {
  id: string;
  type: string;
  body: string | null;
  createdAt: Date;
  actor: { userId: string; user: { name: string } } | null;
}): InvoiceHistoryItem => ({
  id: r.id,
  type: r.type,
  body: r.body,
  actor: r.actor ? { userId: r.actor.userId, name: r.actor.user.name } : null,
  createdAt: r.createdAt.toISOString(),
});

/**
 * The firm's invoices (R7 step 7; contract in packages/types/src/payments). Owner and Admin reach
 * every invoice; Staff only read those of clients assigned to them (others 404) and the routes
 * refuse them every change. The database computes line amounts, subtotal and total and keeps the
 * lifecycle; every change runs in one transaction with its audit row; reads are audited after.
 */
@Injectable()
export class InvoicesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notices: InvoiceNotices,
    @Inject(STRIPE_GATEWAY) private readonly stripe: StripeGateway | null,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    @Inject(INVOICE_LOGO_READER) private readonly readLogo: InvoiceLogoReader,
  ) {}

  private readonly logger = new Logger(InvoicesService.name);

  inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private reach(actor: ClientsActor): Prisma.ClientWhereInput {
    return actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {};
  }

  /** The invoice, if its client is in reach. */
  async load(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
  ): Promise<InvoiceRow> {
    const row = await tx.invoice.findFirst({
      where: { businessId, id, client: this.reach(actor) },
      select: invoiceSelect,
    });
    if (!row) throw notFound();
    return row;
  }

  /**
   * A draft in reach, its row held. A sent invoice is 409 NOT_DRAFT before any lock, so editing
   * one never waits behind a Pay Now; the row is then taken (briefly, as Pay Now does) and read
   * again. Another client's `engagementId` is 404 first, as the contract orders it.
   */
  private async loadDraft(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    engagementId?: string | null,
  ): Promise<InvoiceRow> {
    const first = await this.load(tx, businessId, actor, id);
    await this.checkEngagement(tx, businessId, first.clientId, engagementId);
    if (first.status !== 'DRAFT') throw notDraft();
    await lockInvoice(tx, businessId, id);
    const current = await this.load(tx, businessId, actor, id);
    if (current.status !== 'DRAFT') throw notDraft();
    if (current.archivedAt) throw invoiceArchived();
    return current;
  }

  async list(businessId: string, actor: ClientsActor, q: ListQuery): Promise<InvoiceList> {
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    const term = q.search ? likeEscape(q.search) : undefined;
    const list = await this.inFirm(businessId, async (tx) => {
      if (q.clientId) {
        const client = await tx.client.findFirst({
          where: { AND: [{ businessId, id: q.clientId }, this.reach(actor)] },
          select: { id: true },
        });
        if (!client) throw notFound();
      }
      const where: Prisma.InvoiceWhereInput = {
        AND: [
          { businessId, client: this.reach(actor) },
          q.clientId ? { clientId: q.clientId } : {},
          q.status ? { status: q.status } : {},
          // IP-F10: archived ones only when asked for.
          q.archived === 'include'
            ? {}
            : q.archived === 'only'
              ? { archivedAt: { not: null } }
              : { archivedAt: null },
          term
            ? {
                OR: [
                  { number: { contains: term, mode: 'insensitive' } },
                  { client: { displayName: { contains: term, mode: 'insensitive' } } },
                ],
              }
            : {},
          after
            ? {
                OR: [
                  { createdAt: { lt: after.createdAt } },
                  { createdAt: after.createdAt, id: { lt: after.id } },
                ],
              }
            : {},
        ],
      };
      const rows = await tx.invoice.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        select: invoiceSelect,
      });
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      const { today } = await firmToday(tx, businessId);
      const sent = await dispatchTimes(
        tx,
        businessId,
        page.map((row) => row.id),
      );
      return {
        items: page.map((row) => toListItem(row, today, sent.get(row.id) ?? null)),
        nextCursor: rows.length > q.limit && last ? encodeCursor(last) : null,
        paymentsEnabled: await paymentsEnabled(tx, businessId),
        today,
      };
    });
    // Reads of client data are audited too (CLAUDE.md rule 8), as clients and engagements are.
    await this.audit.log(
      'invoices.listed',
      { type: 'invoice' },
      { count: list.items.length, ...(q.clientId ? { clientId: q.clientId } : {}) },
    );
    return list;
  }

  /**
   * IP-F20 (Octavia, Oct 27): the money collected in the range by method, on the firm's calendar.
   * Stripe payments count once their webhook confirmed them, on the day paid; a confirmed refund
   * comes off on the day it is confirmed (Dashboard Review 2, as the dashboard and All Payments);
   * recorded payments count unless voided. `count` is the payments in the range; a method at or
   * below zero is left out of `items` and `totalCents` (a chart has no slice for it). `months` is
   * all of the money, as All Payments and the dashboard total it, so a refund counts there even
   * when it leaves its method at or below zero. Staff see only their clients' money.
   */
  async paymentMethods(
    businessId: string,
    actor: ClientsActor,
    q: { from?: string | undefined; to?: string | undefined },
  ): Promise<PaymentMethodsSummary> {
    const summary = await this.inFirm(businessId, async (tx) => {
      const { timeZone, today } = await firmToday(tx, businessId);
      const from = q.from ?? `${today.slice(0, 4)}-01-01`;
      const to = q.to ?? today;
      const reach = { client: this.reach(actor) };
      const widen = (d: string, days: number) =>
        new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY);
      const online = await tx.payment.findMany({
        where: {
          businessId,
          status: { in: ['SUCCEEDED', 'REFUNDED'] },
          paidAt: { gte: widen(from, -1), lt: widen(to, 2) },
          invoice: reach,
        },
        select: { amountCents: true, methodType: true, paidAt: true },
      });
      const refunds = await tx.paymentRefund.findMany({
        where: {
          businessId,
          status: 'SUCCEEDED',
          refundedAt: { gte: widen(from, -1), lt: widen(to, 2) },
          payment: { invoice: reach },
        },
        select: { amountCents: true, refundedAt: true, payment: { select: { methodType: true } } },
      });
      const recorded = await tx.offlinePayment.findMany({
        where: {
          businessId,
          voidedAt: null,
          receivedOn: { gte: toDate(from), lte: toDate(to) },
          invoice: reach,
        },
        select: { amountCents: true, method: true, receivedOn: true },
      });
      const totals = new Map<PaymentMethodKey, { amountCents: number; count: number }>();
      // R17: the money by the firm's month (YYYY-MM), every method together, those left out of
      // `items` included.
      const months = new Map<string, number>();
      // A payment adds its amount and one to the count; a refund only takes its amount off.
      const add = (method: PaymentMethodKey, cents: number, payments: number, onDay: string) => {
        const t = totals.get(method) ?? { amountCents: 0, count: 0 };
        totals.set(method, { amountCents: t.amountCents + cents, count: t.count + payments });
        const month = onDay.slice(0, 7);
        months.set(month, (months.get(month) ?? 0) + cents);
      };
      const methodOf = (type: string | null): PaymentMethodKey =>
        type === 'card' ? 'CARD' : type === 'us_bank_account' ? 'ACH' : 'OTHER';
      /** The firm's day of `at`, when it falls in the range. */
      const dayInRange = (at: Date | null) => {
        const onDay = at ? dateIn(timeZone, at) : null;
        return onDay !== null && onDay >= from && onDay <= to ? onDay : null;
      };
      for (const p of online) {
        const onDay = dayInRange(p.paidAt);
        if (onDay) add(methodOf(p.methodType), p.amountCents, 1, onDay);
      }
      for (const r of refunds) {
        const onDay = dayInRange(r.refundedAt);
        if (onDay) add(methodOf(r.payment.methodType), -r.amountCents, 0, onDay);
      }
      for (const p of recorded) add(p.method, p.amountCents, 1, day(p.receivedOn)!);
      const items = PaymentMethodKey.options
        .filter((m) => (totals.get(m)?.amountCents ?? 0) > 0)
        .map((method) => ({ method, ...totals.get(method)! }));
      return {
        from,
        to,
        items,
        totalCents: items.reduce((s, i) => s + i.amountCents, 0),
        months: [...months]
          .filter(([, amountCents]) => amountCents !== 0)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, amountCents]) => ({ month, amountCents })),
      };
    });
    await this.audit.log(
      'invoices.payment_methods.viewed',
      { type: 'invoice' },
      { from: summary.from, to: summary.to, methods: summary.items.length },
    );
    return summary;
  }

  async get(businessId: string, actor: ClientsActor, id: string): Promise<Invoice> {
    const invoice = await this.inFirm(businessId, async (tx) => {
      const row = await this.load(tx, businessId, actor, id);
      return await invoiceOf(tx, businessId, row, (await firmToday(tx, businessId)).today);
    });
    await this.audit.log(
      'invoice.viewed',
      { type: 'invoice', id },
      { clientId: invoice.client.id },
    );
    return invoice;
  }

  /**
   * The client (404) and the service (one of this client's, 404); true when it is archived. With
   * a catalog service (I-N01) the client row is held for update from the start, as the Requested
   * engagement needs, so two saves at once queue instead of deadlocking on the upgrade.
   */
  private async checkClient(
    tx: TxClient,
    businessId: string,
    clientId: string,
    engagementId: string | null | undefined,
    catalogService?: string,
  ): Promise<boolean> {
    if (catalogService) {
      await tx.$queryRaw`
        SELECT 1 FROM clients WHERE business_id = ${businessId}::uuid AND id = ${clientId}::uuid FOR UPDATE`;
    } else {
      await tx.$queryRaw`
        SELECT 1 FROM clients WHERE business_id = ${businessId}::uuid AND id = ${clientId}::uuid FOR SHARE`;
    }
    const client = await tx.client.findFirst({
      where: { businessId, id: clientId },
      select: { archivedAt: true },
    });
    if (!client) throw notFound();
    await this.checkEngagement(tx, businessId, clientId, engagementId);
    return client.archivedAt !== null;
  }

  /** `engagementId`, when given, must be one of this client's services (404 otherwise). */
  private async checkEngagement(
    tx: TxClient,
    businessId: string,
    clientId: string,
    engagementId: string | null | undefined,
  ): Promise<void> {
    if (!engagementId) return;
    const service = await tx.engagement.findFirst({
      where: { businessId, clientId, id: engagementId },
      select: { id: true },
    });
    if (!service) throw notFound();
  }

  /**
   * Writes a draft's fields and lines. The discount goes on last, after the lines made the
   * subtotal, so the database's `total = subtotal - discount >= 0` holds after every statement.
   */
  private async writeDraft(
    tx: TxClient,
    businessId: string,
    id: string,
    body: DraftBody,
    actorUserId: string,
  ) {
    const where = { businessId_id: { businessId, id } };
    await this.checkTerms(tx, businessId, id, body.paymentTerms ?? null);
    const current = await tx.invoice.findUniqueOrThrow({
      where,
      select: {
        status: true,
        entityId: true,
        clientId: true,
        taxRateId: true,
        templateId: true,
        allowTip: true,
        discountReason: true,
        assignedUserId: true,
        attachments: { select: { documentId: true } },
      },
    });
    const entityId =
      current.status === 'DRAFT' || current.status === 'SCHEDULED'
        ? await this.entityIdForDraft(tx, businessId, body)
        : current.entityId;
    await checkDraftExtras(
      tx,
      businessId,
      { ...current, attachedDocumentIds: current.attachments.map((a) => a.documentId) },
      body,
    );
    // R03: read before the lines are replaced, so a line keeps the package it already carries.
    const packageNames = await linePackages(tx, businessId, id, body.lines);
    await tx.invoice.update({ where, data: { discountCents: 0 } });
    await tx.invoiceLine.deleteMany({ where: { businessId, invoiceId: id } });
    await tx.invoiceLine.createMany({
      data: body.lines.map((l, i) => ({
        businessId,
        invoiceId: id,
        description: l.description,
        quantity: l.quantity,
        unitAmountCents: l.unitAmountCents,
        taxable: l.taxable,
        ...(l.packageId
          ? { packageId: l.packageId, itemName: packageNames.get(l.packageId) ?? null }
          : {}),
        sortOrder: i,
      })),
    });
    await tx.invoice.update({
      where,
      data: {
        engagementId: body.engagementId ?? null,
        entityId,
        taxRateId: body.taxRateId ?? null,
        assignedUserId: body.assignedUserId ?? null,
        templateId: body.templateId ?? null,
        discountCents: body.discountCents,
        discountReason:
          body.discountCents === 0
            ? null
            : body.discountReason === undefined
              ? current.discountReason
              : body.discountReason,
        dueOn: toDate(body.dueOn),
        scheduledFor: body.scheduledFor ? toDate(body.scheduledFor) : null,
        paymentTerms: body.paymentTerms ?? null,
        notesToClient: body.notesToClient ?? null,
        internalNote: body.internalNote ?? null,
        // IP-F04: left out, each stays as it is (the email's column default on create). I-D01:
        // requirePaymentBeforeDue is never written (withdrawn): a stored one stays as it is.
        ...(body.emailClient === undefined ? {} : { emailClient: body.emailClient }),
        ...(body.allowTip === undefined ? {} : { allowTip: body.allowTip }),
      },
    });
    await writeAttachments(tx, businessId, id, body.documentIds, actorUserId);
  }

  /**
   * Invoices Review 2 I-N01: the engagement an invoice is for. The one named (checked by
   * checkClient); or, for a catalog service (`serviceId`, the firm's own, active and not archived,
   * else 404, checked even beside `engagementId`), the client's ACTIVE engagement of it, else its
   * Requested (PENDING) one, made once (N8-23's helper).
   */
  private async engagementOf(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    clientId: string,
    body: { engagementId?: string | null; serviceId?: string; servicePackage?: string | null },
  ): Promise<string | null | undefined> {
    if (!body.serviceId) return body.engagementId;
    const service = await tx.service.findFirst({
      where: { businessId, id: body.serviceId, status: 'ACTIVE', archivedAt: null },
      select: { id: true, name: true },
    });
    if (!service) throw notFound();
    if (body.engagementId) return body.engagementId;
    // Payroll Review 3 F12: a plan (a Payroll or Bookkeeping service of Services & Pricing) bills
    // the client's service that is on that plan (its `catalogServiceId`), not a new "(Requested)"
    // one; failing that, the client's service of that kind by id.
    const active =
      (await tx.engagement.findFirst({
        where: { businessId, clientId, catalogServiceId: service.id, status: 'ACTIVE' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      })) ??
      (await tx.engagement.findFirst({
        where: { businessId, clientId, serviceId: service.id, status: 'ACTIVE' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      }));
    if (active) return active.id;
    const requested = await requestedEngagement(tx, this.audit, {
      businessId,
      userId: actor.userId,
      clientId,
      serviceId: service.id,
      // Named for the service, as the invoice shows it ("Bookkeeping (Requested)").
      title: `${service.name} (Requested)`,
      via: 'invoice',
      plan: body.servicePackage ?? null,
    });
    return requested.id;
  }

  /** The legal identity follows the selected catalog service, never a client-supplied entity id. */
  private async entityIdForDraft(
    tx: TxClient,
    businessId: string,
    draft: { engagementId?: string | null; serviceId?: string },
  ): Promise<string | null> {
    return this.entityIdForReferences(
      tx,
      businessId,
      draft.engagementId ?? null,
      draft.engagementId ? [] : [draft.serviceId],
    );
  }

  /** Recurring schedules may name services on several lines; one invoice must have one issuer. */
  private async entityIdForReferences(
    tx: TxClient,
    businessId: string,
    engagementId: string | null,
    serviceIds: (string | null | undefined)[],
  ): Promise<string | null> {
    const ids = new Set(serviceIds.filter((id): id is string => Boolean(id)));
    if (engagementId) {
      const engagement = await tx.engagement.findFirst({
        where: { businessId, id: engagementId },
        select: { serviceId: true, catalogServiceId: true },
      });
      if (!engagement) throw notFound();
      ids.add(engagement.catalogServiceId ?? engagement.serviceId);
    }
    if (ids.size === 0) return null;
    const services = await tx.service.findMany({
      where: { businessId, id: { in: [...ids] } },
      select: { id: true, entityId: true },
    });
    if (services.length !== ids.size) throw notFound();
    const entityIds = new Set(services.map((service) => service.entityId));
    if (entityIds.size > 1) {
      throw conflict('MIXED_ENTITIES', 'An invoice can include services from only one entity');
    }
    return services[0]?.entityId ?? null;
  }

  /** Recurring invoices use the engagement's legal issuer, then the firm's default, then none. */
  private async entityIdForRecurring(
    tx: TxClient,
    businessId: string,
    engagementId: string | null,
  ): Promise<string | null> {
    if (engagementId) {
      const engagement = await tx.engagement.findFirst({
        where: { businessId, id: engagementId },
        select: { serviceId: true, catalogServiceId: true },
      });
      if (!engagement) throw notFound();
      const service = await tx.service.findFirst({
        where: { businessId, id: engagement.catalogServiceId ?? engagement.serviceId },
        select: { entityId: true },
      });
      if (!service) throw notFound();
      if (service.entityId) return service.entityId;
    }
    const defaultEntity = await tx.businessEntity.findFirst({
      where: { businessId, isDefault: true, archivedAt: null },
      select: { id: true },
    });
    return defaultEntity?.id ?? null;
  }

  /** IP-F05: the draft's schedule follows its Recurring settings (see invoice-recurrence.ts). */
  private async writeRecurrence(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: DraftBody,
  ) {
    const row = await this.load(tx, businessId, actor, id);
    if (inStartedSchedule(row)) return;
    // Invoices Review 3 R05: a schedule that would bill $0 is never started. Thrown inside the
    // save's transaction, so neither the invoice nor a waiting schedule is left behind.
    if (body.recurring && row.totalCents <= 0) {
      throw conflict('RECURRING_ZERO_TOTAL', INVOICE_ERRORS.RECURRING_ZERO_TOTAL);
    }
    const { today } = await firmToday(tx, businessId);
    await syncDraftRecurrence(tx, this.audit, businessId, actor.userId, row, body.recurring, today);
  }

  /**
   * Terms a firm's own list (`custom_term_days`) no longer has are 409 TERMS_NOT_OFFERED, except
   * the ones the draft already carries.
   */
  private async checkTerms(tx: TxClient, businessId: string, id: string, terms: string | null) {
    if (terms === null || (STANDARD_PAYMENT_TERMS as readonly string[]).includes(terms)) return;
    const settings = await tx.paymentSettings.findUnique({
      where: { businessId },
      select: { customTermDays: true },
    });
    const draft = await tx.invoice.findUnique({
      where: { businessId_id: { businessId, id } },
      select: { paymentTerms: true },
    });
    const own = (settings?.customTermDays ?? []).map((d) => `net_${d}`);
    if (!own.includes(terms) && draft?.paymentTerms !== terms) {
      throw conflict('TERMS_NOT_OFFERED', INVOICE_ERRORS.TERMS_NOT_OFFERED);
    }
  }

  /**
   * `{prefix}{year}-{4 digits}` (`INV-2026-0001`): the firm's invoice number prefix (Settings >
   * Payments, Invoice Defaults; `INV-` until saved), its calendar year, and the next number of that
   * prefix and year. Invoices Review 3 R16: numbers already issued keep theirs when the prefix
   * changes, and a new prefix counts from 0001. Two prefixes never make the same number (the year
   * and the digits after it end every number). Creates in one firm take their numbers one at a time
   * (a transaction-scoped advisory lock), so two at once never pick the same one.
   */
  async nextNumber(tx: TxClient, businessId: string): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`invoice-number:${businessId}`}, 0))`;
    const year = (await firmToday(tx, businessId)).today.slice(0, 4);
    const settings = await tx.paymentSettings.findUnique({
      where: { businessId },
      select: { invoicePrefix: true },
    });
    // Letters, digits and hyphens only (the settings' check), so none is special in LIKE or a regex.
    const prefix = settings?.invoicePrefix ?? DEFAULT_INVOICE_PREFIX;
    const [row] = await tx.$queryRaw<{ n: number | null }[]>`
      SELECT max(substring(number from ${`^${prefix}[0-9]{4}-([0-9]+)$`}::text)::int) AS n
        FROM invoices WHERE business_id = ${businessId}::uuid AND number LIKE ${`${prefix}${year}-%`}`;
    return invoiceNumber(prefix, year, (row?.n ?? 0) + 1);
  }

  async create(businessId: string, actor: ClientsActor, body: CreateBody): Promise<Invoice> {
    const attempt = () =>
      this.inFirm(businessId, async (tx) => {
        if (
          await this.checkClient(tx, businessId, body.clientId, body.engagementId, body.serviceId)
        ) {
          throw archived();
        }
        // I-N01: a catalog service the client isn't enrolled in becomes a Requested engagement.
        // R16: left out, the note to the client is the firm's Default memo (printed on it), unless
        // the chosen template prints a memo of its own.
        const draft = {
          ...body,
          engagementId: await this.engagementOf(tx, businessId, actor, body.clientId, body),
          notesToClient:
            body.notesToClient === undefined
              ? await defaultMemo(tx, businessId, body.templateId)
              : body.notesToClient,
        };
        const { id } = await tx.invoice.create({
          data: {
            businessId,
            clientId: body.clientId,
            number: await this.nextNumber(tx, businessId),
            createdByUserId: actor.userId,
          },
          select: { id: true },
        });
        await this.writeDraft(tx, businessId, id, draft, actor.userId);
        await this.writeRecurrence(tx, businessId, actor, id, draft);
        const row = await this.load(tx, businessId, actor, id);
        await this.audit.logIn(
          tx,
          'invoice.created',
          { type: 'invoice', id },
          {
            clientId: body.clientId,
            number: row.number,
            totalCents: row.totalCents,
            lines: row.lines.length,
            ...(row.discountReason ? { discountReasonSet: true } : {}),
          },
        );
        return await invoiceOf(tx, businessId, row, (await firmToday(tx, businessId)).today);
      });
    // A number someone else took anyway (a create outside this service) is tried once more.
    return attempt().catch((e: unknown) => {
      if (isUniqueViolation(e)) return attempt();
      throw e;
    });
  }

  /**
   * IP-F18 (Octavia, Oct 27): the invoice of a recurring schedule's next period, made from the
   * schedule (its lines, terms, tax, discount, staff, template and delivery), due by its terms from
   * the period's day. Once per schedule and period (the unique index): a period already made is not
   * made again, the schedule only moves on. It stays a draft for the firm to review, unless `send`
   * is 'now' (Send Now) or 'auto' with the schedule's Auto-send on and the firm's online payments
   * ready; then it opens, and the caller sends its notice after the commit. The schedule moves to
   * its next period, or is completed when none is left. Null when the schedule is not active.
   */
  async makePeriodInvoice(
    tx: TxClient,
    businessId: string,
    scheduleId: string,
    options: { send: 'auto' | 'now'; actorUserId: string | null; now?: Date },
  ): Promise<{ invoiceId: string; opened: boolean } | null> {
    const now = options.now ?? new Date();
    // The daily run has no request: the audit rows name the firm (and the person, on Send Now).
    const at = { businessId, ...(options.actorUserId ? { actorUserId: options.actorUserId } : {}) };
    const s = await tx.recurringInvoice.findFirst({
      where: { businessId, id: scheduleId, status: 'ACTIVE' },
      include: {
        lines: { orderBy: { sortOrder: 'asc' } },
        taxRate: { select: { archivedAt: true } },
        template: { select: { archivedAt: true } },
      },
    });
    if (!s || !s.nextSendOn) return null;
    const periodOn = day(s.nextSendOn)!;
    const made = await tx.invoice.findFirst({
      where: { businessId, recurringInvoiceId: s.id, recurringPeriodOn: s.nextSendOn },
      select: { id: true },
    });
    // Payroll Review 3 F13: the service's Stop Future Billing (Service & Billing) holds the
    // recurring invoices that bill it from its stop day. Send Now says so; the daily run passes
    // the period by without an invoice (as a paused schedule does: a period missed while billing
    // is stopped is not billed afterwards). Resume Billing lets the next period bill again.
    const stopsOn = made ? null : await billingStopOf(tx, businessId, s.engagementId);
    const billingStopped = stopsOn !== null && stopsOn <= periodOn;
    if (billingStopped && options.send === 'now') {
      throw conflict(
        'BILLING_STOPPED',
        `Billing for this service is stopped from ${usDay(stopsOn)}. Resume its billing first.`,
      );
    }
    // R13: a tax rate removed since cannot go on a new invoice, and the tax is never dropped
    // silently: Send Now says so, and the daily run makes a draft for the firm to complete.
    const rateRemoved = !made && !!s.taxRate?.archivedAt;
    if (rateRemoved && !billingStopped && options.send === 'now') {
      throw conflict(
        'TAX_RATE_REMOVED',
        'The tax rate of this recurring invoice was removed. End it and start a new one with a current rate.',
      );
    }
    let invoiceId = made?.id ?? null;
    let opened = false;
    let held: string | null = null;
    if (!invoiceId && !billingStopped) {
      ({ id: invoiceId } = await tx.invoice.create({
        data: {
          businessId,
          clientId: s.clientId,
          number: await this.nextNumber(tx, businessId),
          createdByUserId: options.actorUserId ?? s.createdByUserId,
          recurringInvoiceId: s.id,
          recurringPeriodOn: s.nextSendOn,
        },
        select: { id: true },
      }));
      await tx.invoiceLine.createMany({
        data: s.lines.map((l, i) => ({
          businessId,
          invoiceId: invoiceId!,
          description: l.description,
          quantity: l.quantity,
          unitAmountCents: l.unitAmountCents,
          taxable: l.taxable,
          serviceId: l.serviceId,
          // R03: each invoice the schedule makes bills the same package.
          packageId: l.packageId,
          itemName: l.itemName,
          sortOrder: i,
        })),
      });
      const days = paymentTermDays(s.paymentTerms ?? 'due_on_receipt') ?? 0;
      const due = new Date(`${periodOn}T00:00:00.000Z`);
      due.setUTCDate(due.getUTCDate() + days);
      await tx.invoice.update({
        where: { businessId_id: { businessId, id: invoiceId } },
        data: {
          engagementId: s.engagementId,
          entityId: await this.entityIdForRecurring(tx, businessId, s.engagementId),
          taxRateId: rateRemoved ? null : s.taxRateId,
          assignedUserId: s.assignedUserId,
          // A removed template: the firm's default look, as an invoice without one.
          templateId: s.template?.archivedAt ? null : s.templateId,
          discountType: s.discountType,
          discountPercent: s.discountPercent,
          discountCents: s.discountCents,
          discountReason: s.discountReason,
          dueOn: due,
          paymentTerms: s.paymentTerms,
          notesToClient: s.notesToClient,
          emailClient: s.delivery !== 'PORTAL',
        },
      });
      const { totalCents, number } = await tx.invoice.findUniqueOrThrow({
        where: { businessId_id: { businessId, id: invoiceId } },
        select: { totalCents: true, number: true },
      });
      // Send Now always opens it; the daily run only with Auto-send on and Stripe ready. Cards
      // off (Settings > Payments) does not hold it: it goes out without Pay Now (lead, Nov 10).
      const ready = options.send === 'now' || (s.autoSend && (await stripeReady(tx, businessId)));
      held =
        totalCents <= 0
          ? 'nothing_to_pay'
          : rateRemoved
            ? 'tax_rate_removed'
            : !ready
              ? s.autoSend
                ? 'payments_not_ready'
                : 'review'
              : null;
      if (held === null) {
        await tx.invoice.update({
          where: { businessId_id: { businessId, id: invoiceId } },
          data: { status: 'OPEN', issuedAt: now },
        });
        opened = true;
      }
      await this.audit.logIn(
        tx,
        'invoice.created',
        { type: 'invoice', id: invoiceId },
        {
          clientId: s.clientId,
          number,
          totalCents,
          recurringInvoiceId: s.id,
          periodOn,
          discountReasonSet: s.discountReason !== null,
        },
        at,
      );
    }
    // The next period after this one (a resumed schedule may have skipped some), within its end.
    const rule = {
      frequency: s.frequency as RecurrenceRule['frequency'],
      intervalCount: s.intervalCount,
      intervalUnit: s.intervalUnit as RecurrenceRule['intervalUnit'],
    };
    const startOn = day(s.startOn)!;
    const endOn = day(s.endOn);
    const occurrences = s.occurrences + (made || billingStopped ? 0 : 1);
    let next: string | null = null;
    for (let k = Math.max(1, s.occurrences); k < s.occurrences + 1_000; k += 1) {
      const on = recurringPeriodOn(startOn, rule, k);
      if (on <= periodOn) continue;
      if (
        (s.maxOccurrences !== null && occurrences >= s.maxOccurrences) ||
        (endOn !== null && on > endOn)
      )
        break;
      next = on;
      break;
    }
    await tx.recurringInvoice.update({
      where: { businessId_id: { businessId, id: s.id } },
      data: next
        ? { occurrences, nextSendOn: toDate(next) }
        : { occurrences, nextSendOn: null, status: 'COMPLETED', endedAt: now },
    });
    await this.audit.logIn(
      tx,
      made || billingStopped
        ? 'recurring_invoice.period_skipped'
        : 'recurring_invoice.invoice_made',
      { type: 'recurring_invoice', id: s.id },
      {
        invoiceId,
        periodOn,
        opened,
        ...(billingStopped ? { reason: 'billing_stopped', billingStopsOn: stopsOn } : {}),
        ...(held ? { held } : {}),
        ...(options.send === 'now' ? { sendNow: true } : {}),
        nextSendOn: next,
      },
      at,
    );
    return made || billingStopped ? null : { invoiceId: invoiceId!, opened };
  }

  /**
   * PUT: a draft, a scheduled invoice (it stays scheduled), or (Invoices Review 2 I-N06) a sent one
   * with nothing paid, on the same number. A scheduled or sent one needs a reason, kept in the
   * audit with the changed amounts and ids and in its history. A sent one: its open Pay Now
   * checkouts are ended at Stripe first (so the client pays the new amount; a completed one is 409
   * PAYMENT_IN_PROGRESS), and its update goes to the client unless `sendUpdate` is false. Both must
   * leave something to pay. One at a time per invoice, as Pay Now and cancel are.
   */
  async update(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: DraftBody,
  ): Promise<Invoice> {
    // A draft or scheduled invoice is written as before; a sent one may end its open checkouts at
    // Stripe while it holds the row, so it runs one at a time with a checkout's time limit.
    const status = await this.inFirm(
      businessId,
      async (tx) => (await this.load(tx, businessId, actor, id)).status,
    );
    const { invoice, sendUpdate } =
      status === 'OPEN'
        ? await oneAtATime(businessId, id, () =>
            this.database.withScope(
              { kind: 'business', businessId },
              (tx) => this.updateIn(tx, businessId, actor, id, body),
              CHECKOUT_LIMITS,
            ),
          )
        : await this.inFirm(businessId, (tx) => this.updateIn(tx, businessId, actor, id, body));
    // After commit, through the usual invoice email (its own checks and audit).
    if (sendUpdate) return this.resend(businessId, actor, id);
    return invoice;
  }

  private async updateIn(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: DraftBody,
  ): Promise<{ invoice: Invoice; sendUpdate: boolean }> {
    const closed = (s: string) => s === 'PAID' || s === 'CANCELED';
    const first = await this.load(tx, businessId, actor, id);
    await this.checkEngagement(tx, businessId, first.clientId, body.engagementId);
    if (closed(first.status)) throw conflict('INVOICE_CLOSED', INVOICE_ERRORS.INVOICE_CLOSED);
    await lockInvoice(tx, businessId, id);
    const current = await this.load(tx, businessId, actor, id);
    if (closed(current.status)) throw conflict('INVOICE_CLOSED', INVOICE_ERRORS.INVOICE_CLOSED);
    if (current.archivedAt) throw invoiceArchived();
    if (
      await this.checkClient(tx, businessId, current.clientId, body.engagementId, body.serviceId)
    ) {
      throw archived();
    }
    // R05: an invoice of a schedule that already started changes alone, never its schedule, and a
    // one-time invoice already scheduled or sent takes none.
    checkRecurrence(current, body.recurring);
    const sent = current.status === 'OPEN';
    // I-N06: a scheduled or sent invoice changes only with a reason.
    if (current.status !== 'DRAFT' && !body.reason) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'The request is not valid',
        details: [{ path: 'reason', message: 'Say why the invoice changes' }],
      });
    }
    const { today } = await firmToday(tx, businessId);
    // IP-F08: a scheduled invoice stays scheduled, so its send day stays after today.
    if (current.status === 'SCHEDULED') {
      if (!body.scheduledFor || body.scheduledFor <= today) {
        throw conflict('SCHEDULE_PASSED', 'Choose a send day after today');
      }
    }
    if (sent) {
      if (body.scheduledFor) {
        throw conflict('NOT_CORRECTABLE', 'An invoice already sent has no send day to change');
      }
      if (processing(current)) throw paymentInProgress();
      if (holdsMoney(current) || current.payments.some((p) => p.status === 'REFUNDED')) {
        throw conflict(
          'HAS_PAYMENTS',
          'This invoice has a payment on it, so it can no longer be edited',
        );
      }
      if (body.dueOn !== day(current.dueOn) && body.dueOn < today) {
        throw conflict('DUE_DATE_PASSED', 'Choose today or a later due date');
      }
      // A Pay Now page the client opened carries the old amount: end it at Stripe first (a
      // completed one is 409 PAYMENT_IN_PROGRESS, Stripe unreachable 503), as cancel does.
      if (current.payments.some((p) => p.status === 'PENDING')) {
        if (!this.stripe) throw providerUnavailable();
        const stripe = this.stripe;
        await withStripeHold(async () => {
          for (const open of await openCheckouts(tx, stripe, this.audit, businessId, id)) {
            await expireCheckout(tx, stripe, this.audit, businessId, id, open);
          }
        });
      }
    }
    // I-N01: a catalog service the client isn't enrolled in becomes a Requested engagement.
    const draft = {
      ...body,
      engagementId: await this.engagementOf(tx, businessId, actor, current.clientId, body),
    };
    await this.writeDraft(tx, businessId, id, draft, actor.userId);
    // The Recurring settings belong to a draft's or a scheduled invoice's schedule.
    if (!sent) await this.writeRecurrence(tx, businessId, actor, id, draft);
    const row = await this.load(tx, businessId, actor, id);
    // I-N06: a correction leaves something to pay (lines pass through zero while they change, so
    // this is checked here, not by the database). A scheduled one too: it could never open.
    if (current.status !== 'DRAFT' && row.totalCents <= 0) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'The request is not valid',
        details: [
          {
            path: 'lines',
            message: `A ${sent ? 'sent' : 'scheduled'} invoice must leave something to pay`,
          },
        ],
      });
    }
    await this.audit.logIn(
      tx,
      'invoice.updated',
      { type: 'invoice', id },
      {
        clientId: row.clientId,
        totalCents: row.totalCents,
        lines: row.lines.length,
        // The reason is client-visible free text; record a change without copying its contents.
        ...(current.discountReason !== row.discountReason ? { discountReasonChanged: true } : {}),
        ...(current.status === 'DRAFT'
          ? {}
          : {
              status: current.status,
              reason: body.reason,
              changed: changesOf(current, row),
              ...(sent ? { sendUpdate: body.sendUpdate !== false } : {}),
            }),
      },
    );
    if (current.status !== 'DRAFT') {
      // In its history: what changed in money, and the reason (no names).
      await tx.invoiceEvent.create({
        data: {
          businessId,
          invoiceId: id,
          type: 'ACTIVITY_LOGGED',
          actorKind: 'STAFF',
          actorUserId: actor.userId,
          body: editedText(
            current,
            row,
            body.reason ?? '',
            sent ? body.sendUpdate !== false : undefined,
          ),
        },
      });
    }
    return {
      invoice: await invoiceOf(tx, businessId, row, today),
      sendUpdate: sent && body.sendUpdate !== false,
    };
  }

  /**
   * IP-F17 (Octavia, Oct 27): View All Payments: every payment in the range on the firm's
   * calendar, Stripe's (confirmed) and recorded ones (voided ones marked), newest first. Staff see
   * their clients' only. Dashboard Review 2 (decided Nov 15): a refund counts on the day it is
   * confirmed, as on the dashboard: a Stripe payment shows its whole amount on the day paid, and
   * each confirmed refund is its own REFUNDED row (a negative amount) on its own day, so the
   * range's total is the dashboard's for the same days.
   */
  async payments(
    businessId: string,
    actor: ClientsActor,
    q: z.output<typeof ListPaymentsQuery>,
  ): Promise<PaymentPage> {
    const result = await this.inFirm(businessId, async (tx) => {
      const { timeZone, today } = await firmToday(tx, businessId);
      const from = q.from ?? `${today.slice(0, 4)}-01-01`;
      // G11: one client's payments, inside the member's reach.
      const to = q.to ?? today;
      // G11: one client's payments, inside the member's reach.
      const reach: Prisma.InvoiceWhereInput = {
        client: this.reach(actor),
        ...(q.clientId ? { clientId: q.clientId } : {}),
        // C4 (Dashboard Review 2): one service's payments, as Service Breakdown counts them.
        ...(q.serviceId === 'NONE'
          ? { engagementId: null }
          : q.serviceId
            ? { engagement: { serviceId: q.serviceId } }
            : {}),
      };
      const widen = (d: string, days: number) =>
        new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY);
      const invoiceRef = {
        select: { id: true, number: true, client: { select: { id: true, displayName: true } } },
      } as const;
      const online = await tx.payment.findMany({
        where: {
          businessId,
          status: { in: ['SUCCEEDED', 'REFUNDED'] },
          paidAt: { gte: widen(from, -1), lt: widen(to, 2) },
          invoice: reach,
        },
        select: {
          id: true,
          amountCents: true,
          methodType: true,
          paidAt: true,
          invoice: invoiceRef,
        },
      });
      const refunds = await tx.paymentRefund.findMany({
        where: {
          businessId,
          status: 'SUCCEEDED',
          refundedAt: { gte: widen(from, -1), lt: widen(to, 2) },
          payment: { invoice: reach },
        },
        select: {
          id: true,
          amountCents: true,
          refundedAt: true,
          payment: { select: { methodType: true, invoice: invoiceRef } },
        },
      });
      const recorded = await tx.offlinePayment.findMany({
        where: {
          businessId,
          receivedOn: { gte: toDate(from), lte: toDate(to) },
          invoice: reach,
        },
        select: {
          id: true,
          amountCents: true,
          method: true,
          receivedOn: true,
          voidedAt: true,
          invoice: invoiceRef,
        },
      });
      const rows: PaymentRow[] = [];
      const methodOf = (type: string | null) =>
        type === 'card' ? 'CARD' : type === 'us_bank_account' ? 'ACH' : 'OTHER';
      for (const p of online) {
        const on = p.paidAt ? dateIn(timeZone, p.paidAt) : null;
        if (!on || on < from || on > to) continue;
        rows.push({
          id: p.id,
          source: 'STRIPE',
          invoice: { id: p.invoice.id, number: p.invoice.number },
          client: p.invoice.client,
          method: methodOf(p.methodType),
          amountCents: p.amountCents,
          receivedOn: on,
          status: 'RECEIVED',
        });
      }
      for (const r of refunds) {
        const on = r.refundedAt ? dateIn(timeZone, r.refundedAt) : null;
        if (!on || on < from || on > to) continue;
        rows.push({
          id: r.id,
          source: 'STRIPE',
          invoice: { id: r.payment.invoice.id, number: r.payment.invoice.number },
          client: r.payment.invoice.client,
          method: methodOf(r.payment.methodType),
          amountCents: -r.amountCents,
          receivedOn: on,
          status: 'REFUNDED',
        });
      }
      for (const p of recorded) {
        rows.push({
          id: p.id,
          source: 'RECORDED',
          invoice: { id: p.invoice.id, number: p.invoice.number },
          client: p.invoice.client,
          method: p.method,
          amountCents: p.amountCents,
          receivedOn: day(p.receivedOn)!,
          status: p.voidedAt ? 'VOIDED' : 'RECEIVED',
        });
      }
      const term = q.search?.toLowerCase();
      const found = rows
        .filter(
          (r) =>
            !term ||
            r.invoice.number.toLowerCase().includes(term) ||
            r.client.displayName.toLowerCase().includes(term),
        )
        .sort((a, b) => b.receivedOn.localeCompare(a.receivedOn) || b.id.localeCompare(a.id));
      return {
        items: found.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
        total: found.length,
        page: q.page,
        pageSize: q.pageSize,
        from,
        to,
        // The dashboard's money for these days: received, less refunds confirmed in them.
        receivedCents: found
          .filter((r) => r.status !== 'VOIDED')
          .reduce((s, r) => s + r.amountCents, 0),
      };
    });
    await this.audit.log(
      'invoices.payments_listed',
      { type: 'invoice' },
      {
        from: result.from,
        to: result.to,
        count: result.items.length,
        ...(q.clientId ? { clientId: q.clientId } : {}),
      },
    );
    return result;
  }

  /** IP-F17: the recurring invoice schedules, the next to send first (read only; IP-F18 makes them). */
  /**
   * Invoices Review 3 R10: the billing work queue (drafts, scheduled invoices, overdue balances
   * and failed sends), each row with its next action. Staff: their own clients only.
   */
  async workQueue(businessId: string, actor: ClientsActor): Promise<InvoiceWorkQueue> {
    const queue = await this.inFirm(businessId, (tx) =>
      invoiceWorkQueue(tx, businessId, this.reach(actor)),
    );
    await this.audit.log('invoices.work_queue_listed', { type: 'invoice' }, { ...queue.counts });
    return queue;
  }

  async recurring(businessId: string, actor: ClientsActor): Promise<RecurringInvoiceList> {
    const items = await this.inFirm(businessId, async (tx) => {
      const rows = await tx.recurringInvoice.findMany({
        where: { businessId, client: this.reach(actor) },
        orderBy: [{ nextSendOn: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }],
        take: 200,
        select: {
          id: true,
          name: true,
          frequency: true,
          intervalCount: true,
          intervalUnit: true,
          nextSendOn: true,
          status: true,
          occurrences: true,
          autoSend: true,
          autopay: true,
          client: { select: { id: true, displayName: true } },
          lines: { select: { quantity: true, unitAmountCents: true, taxable: true } },
          discountType: true,
          discountPercent: true,
          discountCents: true,
          taxRate: { select: { rateBps: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        client: r.client,
        frequency: r.frequency,
        interval:
          r.frequency === 'CUSTOM' && r.intervalCount && r.intervalUnit
            ? { count: r.intervalCount, unit: r.intervalUnit }
            : null,
        nextSendOn: day(r.nextSendOn),
        status: r.status,
        amountCents: scheduleTotal(r),
        autoSend: r.autoSend,
        autopay: r.autopay,
        // R05: only waiting for its draft to be sent.
        waiting: r.status === 'PAUSED' && r.occurrences === 0,
      }));
    });
    await this.audit.log('invoices.recurring_listed', { type: 'invoice' }, { count: items.length });
    return { items };
  }

  /** IP-F09: the invoice's history: what the firm wrote and logged, newest first. */
  async history(businessId: string, actor: ClientsActor, id: string): Promise<InvoiceHistory> {
    const items = await this.inFirm(businessId, async (tx) => {
      await this.load(tx, businessId, actor, id);
      const rows = await tx.invoiceEvent.findMany({
        // R07: the sends themselves are on the activity timeline, with where they went.
        where: { businessId, invoiceId: id, type: { notIn: [...SEND_EVENT_TYPES] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: historySelect,
      });
      return rows.map(toHistoryItem);
    });
    await this.audit.log(
      'invoice.history_viewed',
      { type: 'invoice', id },
      { count: items.length },
    );
    return { items };
  }

  /**
   * Invoices Review 3 R07: the invoice's activity timeline: each time the invoice, a reminder or a
   * receipt went to the client, with who did it, when, where it went (a masked address) and what
   * became of it. Staff reach their own clients' invoices only (404 otherwise); the read is audited.
   */
  async timeline(businessId: string, actor: ClientsActor, id: string): Promise<InvoiceTimeline> {
    const timeline = await this.inFirm(businessId, async (tx) => {
      const row = await this.load(tx, businessId, actor, id);
      return invoiceTimeline(tx, businessId, {
        id,
        clientId: row.clientId,
        emailClient: row.emailClient,
      });
    });
    await this.audit.log(
      'invoice.history_viewed',
      { type: 'invoice', id },
      { timeline: true, count: timeline.items.length },
    );
    return timeline;
  }

  /** IP-F09: Add Note or Log Activity: firm only, kept in the invoice's history and audited. */
  async addHistory(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: z.output<typeof AddInvoiceHistoryRequest>,
  ): Promise<InvoiceHistoryItem> {
    return this.inFirm(businessId, async (tx) => {
      const invoice = await this.load(tx, businessId, actor, id);
      const row = await tx.invoiceEvent.create({
        data: {
          businessId,
          invoiceId: id,
          type: body.type,
          actorKind: 'STAFF',
          actorUserId: actor.userId,
          body: body.body,
        },
        select: historySelect,
      });
      await this.audit.logIn(
        tx,
        body.type === 'NOTE' ? 'invoice.note_added' : 'invoice.activity_logged',
        { type: 'invoice', id },
        { clientId: invoice.clientId, length: body.body.length },
      );
      return toHistoryItem(row);
    });
  }

  /**
   * IP-F09: the invoice as a PDF under the firm's own prefix, behind a 5-minute link. What the
   * client is billed only; the firm's notes and history never go on it.
   */
  async pdf(businessId: string, actor: ClientsActor, id: string): Promise<InvoicePdfLink> {
    const { invoice, firm, logoKeys } = await this.inFirm(businessId, async (tx) => {
      const row = await this.load(tx, businessId, actor, id);
      const business = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      });
      const { today } = await firmToday(tx, businessId);
      return {
        invoice: await invoiceOf(tx, businessId, row, today),
        firm: business.name,
        // R04: none for a template set to "No logo", as on the invoice page.
        logoKeys:
          row.template?.showLogo === false ? [] : await pdfLogoKeys(tx, businessId, row.entityId),
      };
    });
    const link = await invoicePdfLink(
      this.files,
      businessId,
      invoice,
      firm,
      await readPdfLogo(this.readLogo, businessId, logoKeys, this.logger),
    );
    await this.audit.log('invoice.pdf_exported', { type: 'invoice', id });
    return link;
  }

  /**
   * IP-F08 (Octavia, Oct 27): the dates of an invoice on its way, same number. Scheduled: its
   * send day (after today) and due date. Open with something to pay: its due date (today or
   * later). Once dispatched (IP-F07) a reason is required; the change and the reason are audited.
   */
  async correct(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: z.output<typeof CorrectInvoiceRequest>,
  ): Promise<Invoice> {
    return this.inFirm(businessId, async (tx) => {
      await this.load(tx, businessId, actor, id);
      await lockInvoice(tx, businessId, id);
      const current = await this.load(tx, businessId, actor, id);
      const open = current.status === 'OPEN' && money(current).balanceDueCents > 0;
      if (current.status !== 'SCHEDULED' && !open) {
        throw conflict(
          'NOT_CORRECTABLE',
          'Only a scheduled invoice, or an open one with something to pay, can be corrected',
        );
      }
      if (current.status === 'OPEN' && body.scheduledFor !== undefined) {
        throw conflict('NOT_CORRECTABLE', 'An invoice already sent has no send day to change');
      }
      const sentAt = (await dispatchTimes(tx, businessId, [id])).get(id) ?? null;
      if (sentAt && !body.reason) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'The request is not valid',
          details: [{ path: 'reason', message: 'Say why the sent invoice changes' }],
        });
      }
      const { today } = await firmToday(tx, businessId);
      const was = { dueOn: day(current.dueOn), scheduledFor: day(current.scheduledFor) };
      const next = {
        dueOn: body.dueOn ?? was.dueOn,
        scheduledFor: body.scheduledFor ?? was.scheduledFor,
      };
      if (body.scheduledFor !== undefined && body.scheduledFor <= today) {
        throw conflict('SCHEDULE_PASSED', 'Choose a send day after today');
      }
      if (body.dueOn !== undefined && body.dueOn < today) {
        throw conflict('DUE_DATE_PASSED', 'Choose today or a later due date');
      }
      if (
        current.status === 'SCHEDULED' &&
        next.dueOn !== null &&
        next.scheduledFor !== null &&
        next.dueOn < next.scheduledFor
      ) {
        throw conflict('DUE_BEFORE_SEND', 'The due date cannot come before the send day');
      }
      const changed = {
        ...(next.dueOn !== was.dueOn ? { dueOn: { from: was.dueOn, to: next.dueOn } } : {}),
        ...(next.scheduledFor !== was.scheduledFor
          ? { scheduledFor: { from: was.scheduledFor, to: next.scheduledFor } }
          : {}),
      };
      if (Object.keys(changed).length > 0) {
        await tx.invoice.update({
          where: { businessId_id: { businessId, id } },
          data: {
            ...(changed.dueOn ? { dueOn: next.dueOn ? toDate(next.dueOn) : null } : {}),
            ...(changed.scheduledFor
              ? { scheduledFor: next.scheduledFor ? toDate(next.scheduledFor) : null }
              : {}),
          },
        });
        await this.audit.logIn(
          tx,
          'invoice.corrected',
          { type: 'invoice', id },
          {
            clientId: current.clientId,
            ...changed,
            sent: sentAt !== null,
            ...(body.reason ? { reason: body.reason } : {}),
          },
        );
      }
      return await invoiceOf(tx, businessId, await this.load(tx, businessId, actor, id), today);
    });
  }

  /**
   * A draft goes to the client: SCHEDULED when its scheduled day is after the firm's today (the
   * daily job opens it then), otherwise OPEN now with `scheduled_for` cleared. Q24 (I-N03, Send
   * Now): a SCHEDULED invoice opens now the same way (audited `invoice.sent` with `sentNow`). Opening
   * sends `invoice.sent` to the client after the change commits.
   */
  async send(
    businessId: string,
    actor: ClientsActor,
    id: string,
    /** Invoices Review 3 R08: the channel this send names (left out: the invoice's own). */
    body: { emailClient?: boolean | undefined } = {},
  ): Promise<Invoice> {
    const { invoice, opened } = await this.inFirm(businessId, async (tx) => {
      const first = await this.load(tx, businessId, actor, id);
      if (first.status === 'SCHEDULED') {
        return this.sendNow(tx, businessId, actor, id, body.emailClient);
      }
      const current = await this.loadDraft(tx, businessId, actor, id);
      if (await this.checkClient(tx, businessId, current.clientId, null)) throw archived();
      if (current.totalCents <= 0) throw zeroTotal();
      const { today } = await firmToday(tx, businessId);
      const scheduledFor = day(current.scheduledFor);
      const later = scheduledFor !== null && scheduledFor > today;
      const dueOn = day(current.dueOn);
      if (!later && dueOn !== null && dueOn < today) {
        throw conflict('DUE_DATE_PASSED', 'The due date has passed; change it first');
      }
      await tx.invoice.update({
        where: { businessId_id: { businessId, id } },
        data: {
          ...(later
            ? { status: 'SCHEDULED' as const }
            : { status: 'OPEN' as const, issuedAt: new Date(), scheduledFor: null }),
          // R08: Send to Client (email too) or Publish to Portal (no email), kept on the invoice.
          ...(body.emailClient === undefined ? {} : { emailClient: body.emailClient }),
        },
      });
      await startRecurrence(
        tx,
        this.audit,
        businessId,
        current,
        scheduledFor !== null && later ? scheduledFor : today,
        body.emailClient,
      );
      const row = await this.load(tx, businessId, actor, id);
      await this.audit.logIn(
        tx,
        later ? 'invoice.scheduled' : 'invoice.sent',
        { type: 'invoice', id },
        {
          clientId: row.clientId,
          number: row.number,
          totalCents: row.totalCents,
          // R08: how it goes: the email and the portal notice, or the portal notice only.
          channel: row.emailClient ? 'EMAIL_AND_PORTAL' : 'PORTAL_ONLY',
        },
      );
      return { invoice: await invoiceOf(tx, businessId, row, today), opened: !later };
    });
    if (opened) await this.notices.send('invoice.sent', businessId, id, actor.userId);
    return invoice;
  }

  /**
   * Q24 (I-N03, the lead's (b)): Send Now on a SCHEDULED invoice. Under the invoice's lock it opens
   * now as the daily job would (OPEN, `issued_at` now, `scheduled_for` cleared), audited
   * `invoice.sent` with `sentNow` and the day it was scheduled for. A recurring schedule keeps the
   * days it started with. One the job (or a cancel) changed meanwhile is answered as it is now.
   */
  private async sendNow(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    id: string,
    emailClient?: boolean,
  ) {
    await lockInvoice(tx, businessId, id);
    const current = await this.load(tx, businessId, actor, id);
    const { today } = await firmToday(tx, businessId);
    if (current.status !== 'SCHEDULED') {
      return { invoice: await invoiceOf(tx, businessId, current, today), opened: false };
    }
    if (await this.checkClient(tx, businessId, current.clientId, null)) throw archived();
    if (current.totalCents <= 0) throw zeroTotal();
    const dueOn = day(current.dueOn);
    if (dueOn !== null && dueOn < today) {
      throw conflict('DUE_DATE_PASSED', 'The due date has passed; change it first');
    }
    await tx.invoice.update({
      where: { businessId_id: { businessId, id } },
      data: {
        status: 'OPEN',
        issuedAt: new Date(),
        scheduledFor: null,
        ...(emailClient === undefined ? {} : { emailClient }),
      },
    });
    await this.audit.logIn(
      tx,
      'invoice.sent',
      { type: 'invoice', id },
      {
        clientId: current.clientId,
        number: current.number,
        totalCents: current.totalCents,
        channel: (emailClient ?? current.emailClient) ? 'EMAIL_AND_PORTAL' : 'PORTAL_ONLY',
        sentNow: true,
        scheduledFor: day(current.scheduledFor),
      },
    );
    const row = await this.load(tx, businessId, actor, id);
    return { invoice: await invoiceOf(tx, businessId, row, today), opened: true };
  }

  /**
   * IP-F10 (Octavia, Oct 27): Resend. An open invoice with something still to pay goes to the client
   * again: its `invoice.sent` email (when the invoice emails the client) and bell item, as on Send.
   * Nothing on the invoice changes; the resend is audited. 409 NOT_RESENDABLE for a draft,
   * scheduled, paid or canceled one, or one with nothing left to pay.
   */
  async resend(businessId: string, actor: ClientsActor, id: string): Promise<Invoice> {
    const invoice = await this.inFirm(businessId, async (tx) => {
      const row = await this.load(tx, businessId, actor, id);
      const { today } = await firmToday(tx, businessId);
      const view = await invoiceOf(tx, businessId, row, today);
      if (view.status !== 'OPEN' || view.balanceDueCents <= 0) {
        throw conflict(
          'NOT_RESENDABLE',
          'Only a sent invoice with something still to pay can be sent again',
        );
      }
      if (await this.checkClient(tx, businessId, row.clientId, null)) throw archived();
      await this.audit.logIn(
        tx,
        'invoice.resent',
        { type: 'invoice', id },
        { clientId: row.clientId, number: row.number },
      );
      return view;
    });
    await this.notices.send('invoice.sent', businessId, id, actor.userId);
    return invoice;
  }

  /**
   * Client Portal Review 3 R10: every View or Pay link emailed for the invoice that still works
   * stops now. A checkout already open at Stripe stays; Resend emails a new link.
   */
  async revokePayLinks(
    businessId: string,
    actor: ClientsActor,
    id: string,
  ): Promise<RevokedPayLinks> {
    return this.inFirm(businessId, async (tx) => {
      const row = await this.load(tx, businessId, actor, id);
      const revoked = await revokePayLinks(tx, businessId, { invoiceId: id }, actor.userId);
      if (revoked > 0) {
        await this.audit.logIn(
          tx,
          'invoice.pay_links_revoked',
          { type: 'invoice', id },
          { clientId: row.clientId, number: row.number, revoked },
        );
      }
      return { revoked };
    });
  }

  /**
   * Cancels a draft, scheduled or open invoice. Its open Checkout Sessions are expired at Stripe
   * first, so nobody can pay it afterwards; a payment Stripe is still settling is 409. A canceled
   * draft loses `scheduled_for` (the portal never shows it); a canceled SCHEDULED one keeps it.
   */
  async cancel(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: z.output<typeof CancelInvoiceRequest>,
  ): Promise<Invoice> {
    return oneAtATime(businessId, id, () => this.cancelNow(businessId, actor, id, body));
  }

  private async cancelNow(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: z.output<typeof CancelInvoiceRequest>,
  ): Promise<Invoice> {
    return this.database.withScope(
      { kind: 'business', businessId },
      async (tx) => {
        // In reach first (404 otherwise), then the row, waiting briefly (409 while a Pay Now runs).
        await this.load(tx, businessId, actor, id);
        await lockInvoice(tx, businessId, id);
        const current = await this.load(tx, businessId, actor, id);
        if (current.status === 'PAID' || current.status === 'CANCELED') {
          throw conflict('INVOICE_CLOSED', INVOICE_ERRORS.INVOICE_CLOSED);
        }
        if (current.archivedAt) throw invoiceArchived();
        if (processing(current)) throw paymentInProgress();
        if (holdsMoney(current)) throw conflict('HAS_PAYMENTS', INVOICE_ERRORS.HAS_PAYMENTS);
        await endDraftRecurrence(tx, this.audit, businessId, current);
        const unsettled = current.payments.some((p) => p.status === 'PENDING');
        if (unsettled) {
          if (!this.stripe) throw providerUnavailable();
          const stripe = this.stripe;
          await withStripeHold(async () => {
            for (const open of await openCheckouts(tx, stripe, this.audit, businessId, id)) {
              await expireCheckout(tx, stripe, this.audit, businessId, id, open);
            }
          });
        }
        await tx.invoice.update({
          where: { businessId_id: { businessId, id } },
          data: {
            status: 'CANCELED',
            canceledAt: new Date(),
            cancelReason: body.reason,
            ...(current.status === 'DRAFT' ? { scheduledFor: null } : {}),
          },
        });
        const row = await this.load(tx, businessId, actor, id);
        await this.audit.logIn(
          tx,
          'invoice.canceled',
          { type: 'invoice', id },
          { clientId: row.clientId, fromStatus: current.status, totalCents: row.totalCents },
        );
        return await invoiceOf(tx, businessId, row, (await firmToday(tx, businessId)).today);
      },
      CHECKOUT_LIMITS,
    );
  }

  // ---------- IP-F10: archive, never delete ----------

  /**
   * Archives a draft: it leaves the lists (`archived` asks for it) and nothing else about it
   * changes. Paid and canceled invoices follow once the database lets their `archived_at` change
   * (its rules keep them final); until then, and for one still owed, 409 NOT_ARCHIVABLE.
   * Archiving one that is archived changes nothing and audits nothing.
   */
  archive(businessId: string, actor: ClientsActor, id: string): Promise<Invoice> {
    return this.setArchived(businessId, actor, id, 'archive');
  }

  /** Delete on a draft never sent archives it (the app never deletes an invoice). */
  deleteDraft(businessId: string, actor: ClientsActor, id: string): Promise<Invoice> {
    return this.setArchived(businessId, actor, id, 'delete');
  }

  /** Back in the lists as it was. */
  restore(businessId: string, actor: ClientsActor, id: string): Promise<Invoice> {
    return this.setArchived(businessId, actor, id, 'restore');
  }

  private async setArchived(
    businessId: string,
    actor: ClientsActor,
    id: string,
    how: 'archive' | 'delete' | 'restore',
  ): Promise<Invoice> {
    return this.inFirm(businessId, async (tx) => {
      await this.load(tx, businessId, actor, id);
      await lockInvoice(tx, businessId, id);
      const current = await this.load(tx, businessId, actor, id);
      const { today } = await firmToday(tx, businessId);
      if (how === 'delete') {
        const sent = await dispatchTimes(tx, businessId, [id]);
        if (current.status !== 'DRAFT' || current.issuedAt || sent.get(id)) {
          throw conflict('NOT_DELETABLE', INVOICE_ERRORS.NOT_DELETABLE);
        }
      } else if (how === 'archive' && current.status !== 'DRAFT') {
        throw conflict('NOT_ARCHIVABLE', INVOICE_ERRORS.NOT_ARCHIVABLE);
      }
      const archive = how !== 'restore';
      if (archive === (current.archivedAt !== null)) {
        return await invoiceOf(tx, businessId, current, today);
      }
      await tx.invoice.update({
        where: { businessId_id: { businessId, id } },
        data: { archivedAt: archive ? new Date() : null },
      });
      const row = await this.load(tx, businessId, actor, id);
      await this.audit.logIn(
        tx,
        how === 'delete' ? 'invoice.deleted' : archive ? 'invoice.archived' : 'invoice.restored',
        { type: 'invoice', id },
        {
          clientId: row.clientId,
          number: row.number,
          status: row.status,
          ...(how === 'delete' ? { archived: true } : {}),
        },
      );
      return await invoiceOf(tx, businessId, row, today);
    });
  }
}

/**
 * A recurring schedule's amount as each invoice will bill it, as Create Invoice's summary works it
 * out: the lines, less the discount (a percent one in whole cents), plus the schedule's tax rate on
 * its taxable lines (R55's IP-F03).
 */
export function scheduleTotal(r: {
  lines: { quantity: Prisma.Decimal; unitAmountCents: number; taxable: boolean }[];
  discountType: 'FIXED' | 'PERCENT';
  discountPercent: Prisma.Decimal | null;
  discountCents: number;
  taxRate: { rateBps: number } | null;
}): number {
  const lines = r.lines.map((l) => ({
    quantity: Number(l.quantity),
    unitAmountCents: l.unitAmountCents,
    taxable: l.taxable,
  }));
  const subtotal = invoiceTotals({ lines }).subtotalCents;
  const discountCents =
    r.discountType === 'PERCENT' && r.discountPercent !== null
      ? Math.round((subtotal * Number(r.discountPercent)) / 100)
      : r.discountCents;
  return invoiceTotals({ lines, discountCents, taxRateBps: r.taxRate?.rateBps ?? 0 }).totalCents;
}
