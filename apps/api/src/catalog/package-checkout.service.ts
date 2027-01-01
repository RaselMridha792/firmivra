import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  NO_PAYMENT_DUE_LABEL,
  type PackageCheckoutErrorCode,
  type PackageCheckoutQuote,
  type PackageOrder,
  type PackageOrderKind,
  type PackageOrderList,
  type PackageOrderSummary,
  type PlaceTestOrderRequest,
  type PromotionCodeCheck,
  type TestOrderDiscount,
} from '@firmivra/types';
import type { z } from 'zod';
import { usableTimeZone } from '../appointments/calendar.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { AuditService } from '../audit/audit.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { defaultMemo, firmToday, toDate } from '../payments/invoices/invoice-view.js';
import { InvoicesService } from '../payments/invoices/invoices.service.js';
import { packagePublicState } from './catalog-packages.service.js';
import {
  dayOf,
  discountOf,
  errors,
  inFirm,
  isUniqueViolation,
  lockRow,
  packagePricing,
  pricedService,
} from './catalog.shared.js';
import {
  type AppliedPromotion,
  automaticFor,
  type CheckoutLine,
  checkoutTotals,
  type CheckoutTotals,
  manualDiscount,
  packageLines,
  promotionsToApply,
} from './package-checkout-math.js';
import { isNewClient } from './new-client.js';
import {
  promotionEligibility,
  type PromotionItem,
  type PromotionRules,
} from './promotion-eligibility.js';

type TestBody = z.output<typeof PlaceTestOrderRequest>;

/** One choice at checkout, from the client or (a test) from the firm. */
export interface CheckoutChoice {
  addOnIds: string[];
  promoCode?: string | null;
  /** Test orders only. */
  discount?: TestOrderDiscount | null;
}

/** Who is ordering: the client's own login, or a staff member placing a test order. */
type Buyer =
  | { kind: 'client'; clientAccountId: string; userId: string }
  | { kind: 'test'; clientId: string; userId: string };

const fail = (
  Kind: typeof ConflictException | typeof BadRequestException,
  code: PackageCheckoutErrorCode,
  message: string,
  path?: string,
) => new Kind({ code, message, ...(path ? { details: [{ path, message }] } : {}) });

const DISCOUNT_PROBLEM = {
  NEGATIVE: 'The discount cannot be negative',
  OVER_100: 'Use at most 100%',
  MORE_THAN_TOTAL: 'The discount is more than the order costs. The total cannot go below $0.',
} as const;

/** A moment as "Jan 15, 2030, 10:30 AM CST" in the firm's zone, so the zone is always named. */
export const whenIn = (timeZone: string, at: string): string =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(at));

/** R13: each state named, with what the buyer can do next. The entered code is never dropped. */
export function promoStateMessage(check: PromotionCodeCheck): string {
  const name = check.promotion ? `"${check.promotion.name}"` : 'This code';
  const list = check.scope.join(', ');
  // The exact start or end in the firm's zone; the calendar day when the zone is not known.
  const at = (exact: string | null | undefined, day: string | null | undefined) =>
    exact && check.timeZone ? whenIn(check.timeZone, exact) : (day ?? null);
  const starts = at(check.promotion?.startsAt, check.promotion?.startsOn);
  const ended = at(check.promotion?.endsAt, check.promotion?.endsOn);
  switch (check.result) {
    case 'APPLIES':
      return `${name} applies.`;
    case 'UNKNOWN_CODE':
      return 'No promotion uses this code. Check the spelling or ask the firm for a current code.';
    case 'NOT_ACTIVE':
      return `${name} is not active. Ask the firm for a current code.`;
    case 'NOT_STARTED':
      return `${name} has not started yet${starts ? ` (it starts on ${starts})` : ''}. Try again after it starts, or continue without the code.`;
    case 'EXPIRED':
      return `${name} has expired${ended ? ` (it ended on ${ended})` : ''}. Ask the firm for a current code, or continue without it.`;
    case 'WRONG_CATEGORY':
    case 'WRONG_SERVICE':
    case 'WRONG_PACKAGE':
      return `${name} is not for this package${list ? `; it is for: ${list}` : ''}. Remove the code to continue, or choose an item it covers.`;
    case 'NEW_CLIENTS_ONLY':
      return `${name} is for new clients. Remove the code to continue, or ask the firm for a code you can use.`;
    case 'EXISTING_CLIENTS_ONLY':
      return `${name} is for existing clients. Remove the code to continue, or ask the firm for a code you can use.`;
    case 'DOES_NOT_STACK':
      return `${name} cannot combine with "${check.conflict?.name ?? 'another promotion'}", which already applies. Remove the code to continue with that discount.`;
    case 'USAGE_LIMIT_REACHED':
      return `${name} has reached its usage limit. Ask the firm for another code, or continue without it.`;
  }
}

const packageInclude = {
  category: { select: { id: true } },
  items: {
    where: { included: true },
    // A steady order: the last service's share takes what rounding left.
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: {
      service: {
        select: {
          name: true,
          pricingType: true,
          basePriceCents: true,
          lineItemMode: true,
          lineItems: { select: { quantity: true, rateCents: true } },
          taxable: true,
          entityId: true,
        },
      },
    },
  },
  addOns: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    // An add-on taken from a service is taxed as that service is.
    include: { addOn: { select: { service: { select: { taxable: true } } } } },
  },
} satisfies Prisma.ServicePackageInclude;

const promotionInclude = {
  targets: true,
  _count: { select: { redemptions: true } },
} satisfies Prisma.PromotionInclude;
type PromotionRow = Prisma.PromotionGetPayload<{ include: typeof promotionInclude }>;

const rulesOf = (p: PromotionRow): PromotionRules & { promoCode: string | null } => ({
  id: p.id,
  name: p.name,
  status: p.status,
  startsAt: p.startsAt,
  endsAt: p.endsAt,
  appliesTo: p.appliesTo,
  targets: p.targets,
  allowStacking: p.allowStacking,
  discountType: p.discountType,
  discountPercent: p.discountPercent === null ? null : Number(p.discountPercent),
  discountCents: p.discountCents,
  promoCode: p.promoCode,
  eligibility: p.eligibility,
});

const orderInclude = {
  package: { select: { name: true } },
  invoice: { select: { number: true, status: true, paidAt: true } },
  client: { select: { displayName: true } },
  promotion: { select: { name: true, promoCode: true } },
} satisfies Prisma.PackageOrderInclude;
type OrderRow = Prisma.PackageOrderGetPayload<{ include: typeof orderInclude }>;

const snapshotAddOns = (value: Prisma.JsonValue): { name: string; priceCents: number }[] =>
  Array.isArray(value)
    ? value.flatMap((a) =>
        a && typeof a === 'object' && !Array.isArray(a) && typeof a['name'] === 'string'
          ? [{ name: a['name'], priceCents: Number(a['priceCents'] ?? 0) }]
          : [],
      )
    : [];

/**
 * `forClient`: a $0 order's invoice is the firm's own record (closed, nothing to collect), so the
 * client's order does not name it; they read "Confirmed — no payment due".
 */
const toOrder = (o: OrderRow, forClient = false): PackageOrder => ({
  id: o.id,
  packageId: o.packageId,
  packageName: o.package.name,
  addOns: snapshotAddOns(o.addOns),
  subtotalCents: o.subtotalCents,
  discountCents: o.discountCents,
  discountReason: o.discountReason,
  taxCents: o.taxCents,
  totalCents: o.totalCents,
  status: o.status,
  isTest: o.isTest,
  invoiceId: forClient && o.totalCents === 0 ? null : o.invoiceId,
  invoiceNumber: forClient && o.totalCents === 0 ? null : (o.invoice?.number ?? null),
  createdAt: o.createdAt.toISOString(),
  paidAt: o.paidAt?.toISOString() ?? null,
});

interface Priced {
  quote: PackageCheckoutQuote;
  totals: CheckoutTotals;
  promotions: AppliedPromotion[];
  /** The invoice's lines: the package's price (by service when its tax is mixed), the add-ons. */
  lines: CheckoutLine[];
  taxRateId: string | null;
  entityId: string | null;
}

/**
 * Services & Pricing Review 3, package checkout (R9, R3/R10, R13). The totals always come from the
 * catalog, never from the request. A real order has an invoice: with something to pay it is issued
 * and the client pays it with Pay Now as any invoice (no charge is made here); at $0 the order is
 * complete at once and its invoice, which has nothing to collect, is closed: staff see it with its
 * reason, the client never does (they read "Confirmed — no payment due"). A real order tells the
 * firm (a bell item and an email for the Owners, the Admins and the client's assigned member). A
 * test order (R9) has no invoice, no charge, no notice to anyone and uses no promotion: it is only
 * a record, kept apart by `is_test`. One order per idempotency key. Who the client is (new to the
 * firm or not, new-client.ts) decides the promotions kept for new or for existing clients.
 */
@Injectable()
export class PackageCheckoutService {
  private readonly logger = new Logger('PackageCheckout');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly notifier: Notifier,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The client's totals for a choice. Saves nothing. */
  quoteForClient(
    businessId: string,
    clientAccountId: string,
    packageId: string,
    choice: CheckoutChoice,
  ): Promise<PackageCheckoutQuote> {
    return inFirm(this.database, businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      return (await this.price(tx, businessId, packageId, clientId, choice, 'client')).quote;
    });
  }

  /** R9: the firm's totals for a test order. Saves nothing. */
  quoteForTest(
    businessId: string,
    packageId: string,
    choice: CheckoutChoice & { clientId: string },
  ): Promise<PackageCheckoutQuote> {
    return inFirm(this.database, businessId, async (tx) => {
      const clientId = await this.firmClient(tx, businessId, choice.clientId);
      return (await this.price(tx, businessId, packageId, clientId, choice, 'test')).quote;
    });
  }

  placeForClient(
    businessId: string,
    buyer: { clientAccountId: string; userId: string },
    packageId: string,
    choice: CheckoutChoice & { idempotencyKey: string },
  ): Promise<PackageOrder> {
    return this.place(businessId, { kind: 'client', ...buyer }, packageId, choice);
  }

  placeTest(
    businessId: string,
    userId: string,
    packageId: string,
    body: TestBody,
  ): Promise<PackageOrder> {
    return this.place(businessId, { kind: 'test', clientId: body.clientId, userId }, packageId, {
      addOnIds: body.addOnIds,
      promoCode: body.promoCode,
      discount: body.discount,
      idempotencyKey: body.idempotencyKey,
    });
  }

  /** The client's own order (404 for anyone else's, and for a test order). */
  orderForClient(
    businessId: string,
    clientAccountId: string,
    orderId: string,
  ): Promise<PackageOrder> {
    return inFirm(this.database, businessId, async (tx) => {
      const clientId = await this.clientOf(tx, businessId, clientAccountId);
      const row = await tx.packageOrder.findFirst({
        where: { businessId, id: orderId, clientId, isTest: false },
        include: orderInclude,
      });
      if (!row) throw errors.notFound();
      return toOrder(await this.settle(tx, row), true);
    });
  }

  /** R9: the package's orders, real and test counted apart, and its latest test orders. */
  summary(businessId: string, packageId: string): Promise<PackageOrderSummary> {
    return inFirm(this.database, businessId, async (tx) => {
      const pkg = await tx.servicePackage.findFirst({
        where: { businessId, id: packageId },
        select: { id: true },
      });
      if (!pkg) throw errors.notFound();
      const groups = await tx.packageOrder.groupBy({
        by: ['isTest'],
        where: { businessId, packageId, status: { not: 'CANCELLED' } },
        _count: { _all: true },
        _sum: { totalCents: true },
      });
      // Orders that used a promotion, by kind: a test order's use is counted here and nowhere
      // else (it is never a redemption and never moves a usage limit).
      const promo = await tx.packageOrder.groupBy({
        by: ['isTest'],
        where: { businessId, packageId, status: { not: 'CANCELLED' }, promotionId: { not: null } },
        _count: { _all: true },
      });
      const of = (isTest: boolean) => {
        const g = groups.find((x) => x.isTest === isTest);
        return {
          count: g?._count._all ?? 0,
          totalCents: g?._sum.totalCents ?? 0,
          promoUses: promo.find((x) => x.isTest === isTest)?._count._all ?? 0,
        };
      };
      const recent = await tx.packageOrder.findMany({
        where: { businessId, packageId, isTest: true },
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
      });
      return {
        real: of(false),
        test: of(true),
        recentTest: recent.map((o) => ({ ...toOrder(o), clientName: o.client.displayName })),
      };
    });
  }

  /**
   * R9: the package's latest orders of one kind, newest first. Sales (REAL) never hold a test
   * order; test orders are read only under their own filter (TEST).
   */
  orders(businessId: string, packageId: string, kind: PackageOrderKind): Promise<PackageOrderList> {
    return inFirm(this.database, businessId, async (tx) => {
      const pkg = await tx.servicePackage.findFirst({
        where: { businessId, id: packageId },
        select: { id: true },
      });
      if (!pkg) throw errors.notFound();
      const where = { businessId, packageId, isTest: kind === 'TEST' };
      const [total, rows] = await Promise.all([
        tx.packageOrder.count({ where }),
        tx.packageOrder.findMany({
          where,
          include: orderInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 50,
        }),
      ]);
      const items = [];
      for (const row of rows) {
        const o = await this.settle(tx, row);
        items.push({
          ...toOrder(o),
          clientId: o.clientId,
          clientName: o.client.displayName,
          promoCode: o.promotion?.promoCode ?? null,
          promotionName: o.promotion?.name ?? null,
        });
      }
      return { kind, total, items };
    });
  }

  private async place(
    businessId: string,
    buyer: Buyer,
    packageId: string,
    choice: CheckoutChoice & { idempotencyKey: string },
  ): Promise<PackageOrder> {
    const attempt = () =>
      inFirm(this.database, businessId, async (tx) => {
        const clientId =
          buyer.kind === 'client'
            ? await this.clientOf(tx, businessId, buyer.clientAccountId)
            : await this.firmClient(tx, businessId, buyer.clientId);
        const again = await this.byKey(
          tx,
          businessId,
          choice.idempotencyKey,
          clientId,
          packageId,
          buyer,
        );
        if (again) return { order: again, placed: null };
        const isTest = buyer.kind === 'test';
        const priced = await this.price(
          tx,
          businessId,
          packageId,
          clientId,
          choice,
          buyer.kind,
          true,
        );
        const { quote } = priced;
        if (quote.promo && quote.promo.result !== 'APPLIES') {
          throw fail(
            ConflictException,
            'PROMO_NOT_APPLICABLE',
            promoStateMessage(quote.promo),
            'promoCode',
          );
        }
        const now = new Date();
        // On a real order this is the invoice's discount reason, which the client reads.
        const reason = quote.discounts.length
          ? quote.discounts
              .map((d) => (d.kind === 'MANUAL' || !isTest ? d.name : `Promotion: ${d.name}`))
              .join('; ')
              .slice(0, 200)
          : null;
        const base = {
          businessId,
          clientId,
          packageId,
          promotionId: priced.promotions[0]?.id ?? null,
          entityId: priced.entityId,
          addOns: quote.addOns.map((a) => ({ name: a.name, priceCents: a.priceCents })),
          subtotalCents: quote.subtotalCents,
          discountCents: quote.discountCents,
          discountReason: reason,
          isTest,
          idempotencyKey: choice.idempotencyKey,
          placedByUserId: buyer.userId,
        };
        let orderId: string;
        if (isTest) {
          // R9: a record only. No invoice, no charge, no notice, no promotion use.
          ({ id: orderId } = await tx.packageOrder.create({
            data: {
              ...base,
              taxCents: quote.taxCents,
              totalCents: quote.totalCents,
              status: 'PAID',
              paidAt: now,
            },
            select: { id: true },
          }));
        } else {
          const invoice = await this.makeInvoice(tx, businessId, clientId, priced, reason, now);
          ({ id: orderId } = await tx.packageOrder.create({
            data: {
              ...base,
              invoiceId: invoice.id,
              // The invoice's own figures, so the order and its invoice always agree.
              taxCents: invoice.taxCents,
              totalCents: invoice.totalCents,
              ...(invoice.totalCents === 0
                ? { status: 'PAID' as const, paidAt: now }
                : { status: 'AWAITING_PAYMENT' as const }),
            },
            select: { id: true },
          }));
          // Real orders use the promotion: counted against its limit under the promotion's lock.
          for (const p of priced.promotions) {
            await tx.promotionRedemption.create({
              data: {
                businessId,
                promotionId: p.id,
                invoiceId: invoice.id,
                clientId,
                discountCents: p.cents,
              },
            });
          }
        }
        const row = await tx.packageOrder.findFirstOrThrow({
          where: { businessId, id: orderId },
          include: orderInclude,
        });
        await this.audit.logIn(
          tx,
          isTest ? 'catalog.package_order.test_placed' : 'catalog.package_order.placed',
          { type: 'package_order', id: orderId },
          {
            clientId,
            packageId,
            isTest,
            status: row.status,
            subtotalCents: row.subtotalCents,
            discountCents: row.discountCents,
            taxCents: row.taxCents,
            totalCents: row.totalCents,
            addOns: quote.addOns.length,
            promotionIds: priced.promotions.map((p) => p.id),
            ...(row.invoiceId ? { invoiceId: row.invoiceId } : {}),
          },
        );
        return {
          order: toOrder(row, buyer.kind === 'client'),
          // Only an order made now is told, and never a test.
          placed: isTest || !row.invoiceId ? null : { id: orderId, invoiceId: row.invoiceId },
        };
      });
    let done: Awaited<ReturnType<typeof attempt>>;
    try {
      done = await attempt();
    } catch (e) {
      // Two requests with one key at the same moment: the second finds the first's order. An
      // invoice number someone else took meanwhile is the other unique column: one more try.
      if (!isUniqueViolation(e)) throw e;
      done = await attempt();
    }
    if (done.placed) await this.tell(businessId, buyer, done.order, done.placed);
    return done.order;
  }

  /**
   * After a real order committed: the firm's bell item and email (the Owners, the Admins and the
   * client's assigned member, each under their own notification preferences), and for a $0 order
   * the client's confirmation email, which says the same as their screen. A failure never fails
   * the order and is logged with ids only.
   */
  private async tell(
    businessId: string,
    buyer: Buyer,
    order: PackageOrder,
    placed: { id: string; invoiceId: string },
  ): Promise<void> {
    try {
      const result = await this.notifier.notify({
        businessId,
        event: 'package-order.placed',
        recordId: placed.invoiceId,
        actorUserId: buyer.userId,
        eventKey: `package-order:${placed.id}`,
      });
      if (result.failed) this.logger.warn(`order ${placed.id}: the firm's notice was not written`);
    } catch (error) {
      this.logger.warn(`order ${placed.id}: the firm's notice failed (${errorName(error)})`);
    }
    if (buyer.kind !== 'client' || order.totalCents !== 0) return;
    try {
      const login = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
        tx.clientAccount.findFirst({
          where: { businessId, id: buyer.clientAccountId, status: 'ACTIVE' },
          select: {
            email: true,
            user: { select: { name: true } },
            business: { select: { slug: true } },
          },
        }),
      );
      if (!login) return;
      await this.notify.send({
        template: 'package-order.confirmed',
        to: login.email,
        businessId,
        recipient: { clientAccountId: buyer.clientAccountId },
        data: {
          name: login.user.name,
          packageName: order.packageName,
          status: NO_PAYMENT_DUE_LABEL,
          // The order itself, which reads the same status as this email.
          link: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${login.business.slug}/packages/${order.packageId}/checkout?order=${placed.id}`,
        },
      });
    } catch (error) {
      this.logger.warn(`order ${placed.id}: the confirmation email failed (${errorName(error)})`);
    }
  }

  /** The order already placed with this key, if it is this buyer's same order. */
  private async byKey(
    tx: TxClient,
    businessId: string,
    idempotencyKey: string,
    clientId: string,
    packageId: string,
    buyer: Buyer,
  ): Promise<PackageOrder | null> {
    const row = await tx.packageOrder.findFirst({
      where: { businessId, idempotencyKey },
      include: orderInclude,
    });
    if (!row) return null;
    if (
      row.clientId !== clientId ||
      row.packageId !== packageId ||
      row.isTest !== (buyer.kind === 'test')
    ) {
      throw fail(
        ConflictException,
        'IDEMPOTENCY_KEY_REUSED',
        'This order key was already used for another order. Start the checkout again.',
      );
    }
    return toOrder(await this.settle(tx, row), buyer.kind === 'client');
  }

  /**
   * An order waiting for payment follows its invoice: paid when the invoice is paid (only the
   * payment webhook or the firm's recording marks an invoice paid), cancelled when it is canceled.
   */
  private async settle(tx: TxClient, row: OrderRow): Promise<OrderRow> {
    if (row.status !== 'AWAITING_PAYMENT' || !row.invoice) return row;
    const data =
      row.invoice.status === 'PAID' && row.invoice.paidAt
        ? { status: 'PAID' as const, paidAt: row.invoice.paidAt }
        : row.invoice.status === 'CANCELED'
          ? { status: 'CANCELLED' as const }
          : null;
    if (!data) return row;
    return tx.packageOrder.update({
      where: { businessId_id: { businessId: row.businessId, id: row.id } },
      data,
      include: orderInclude,
    });
  }

  /** The client of this login, never from the URL (404 when the login reaches none). */
  private async clientOf(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
  ): Promise<string> {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId, status: 'ACTIVE' },
      select: { clientId: true, client: { select: { archivedAt: true } } },
    });
    if (!account?.clientId || account.client?.archivedAt) throw errors.notFound();
    return account.clientId;
  }

  /** A test order's client must be one of this firm's (404 otherwise). */
  private async firmClient(tx: TxClient, businessId: string, clientId: string): Promise<string> {
    const client = await tx.client.findFirst({
      where: { businessId, id: clientId, archivedAt: null },
      select: { id: true },
    });
    if (!client) throw errors.notFound();
    return client.id;
  }

  /**
   * The totals of a choice. `lock` (placing an order) holds the code's promotion until the
   * transaction ends, so two orders cannot both take a limit's last use.
   */
  private async price(
    tx: TxClient,
    businessId: string,
    packageId: string,
    /** Who the order is for: decides the promotions kept for new or for existing clients. */
    clientId: string,
    choice: CheckoutChoice,
    mode: 'client' | 'test',
    lock = false,
  ): Promise<Priced> {
    const pkg = await tx.servicePackage.findFirst({
      where: { businessId, id: packageId },
      include: packageInclude,
    });
    if (!pkg) throw errors.notFound();
    // A client buys only what the firm shows online; a test may try a package before it is live.
    if (mode === 'client' ? packagePublicState(pkg) !== 'LIVE' : pkg.archivedAt !== null) {
      throw fail(
        ConflictException,
        'PACKAGE_NOT_AVAILABLE',
        mode === 'client'
          ? 'This package is not offered online right now. Contact the firm to ask about it.'
          : 'An archived package cannot be ordered.',
      );
    }
    const baseCents = packagePricing(
      {
        included: pkg.items.map((i) => pricedService(i.service)),
        packagePriceCents: pkg.packagePriceCents,
        ...discountOf(pkg),
      },
      'read',
    ).packagePriceCents;
    if (baseCents === null) {
      throw fail(
        ConflictException,
        'QUOTE_REQUIRED',
        'This package is priced by quote. Ask the firm about it.',
      );
    }
    const wanted = [...new Set(choice.addOnIds)];
    const addOns = pkg.addOns.filter((a) => wanted.includes(a.id));
    if (
      addOns.length !== wanted.length ||
      (mode === 'client' && wanted.length > 0 && !pkg.allowClientAddOns)
    ) {
      throw errors.invalid('addOnIds', 'Choose add-ons this package offers');
    }
    if (choice.discount && mode !== 'test') throw errors.forbidden();
    if (choice.discount && choice.promoCode) {
      throw fail(
        BadRequestException,
        'DOUBLE_DISCOUNT',
        'Use a promo code or your own discount, not both on one order.',
        'discount',
      );
    }
    const subtotal = baseCents + addOns.reduce((sum, a) => sum + a.priceCents, 0);
    let manual: { cents: number; reason: string } | null = null;
    if (choice.discount) {
      const worked = manualDiscount(choice.discount, subtotal);
      if ('problem' in worked) {
        throw fail(
          BadRequestException,
          'INVALID_DISCOUNT',
          DISCOUNT_PROBLEM[worked.problem],
          'discount.value',
        );
      }
      manual = { cents: worked.cents, reason: choice.discount.reason };
    }

    const item: PromotionItem = {
      kind: 'PACKAGE',
      id: pkg.id,
      categoryId: pkg.category?.id ?? null,
      priceCents: baseCents,
    };
    const now = new Date();
    const timeZone = choice.promoCode ? await firmTimeZone(tx, businessId) : null;
    // The one "new client" rule (new-client.ts), read before this order exists.
    const isNew = await isNewClient(tx, businessId, clientId);
    const codeless = () =>
      tx.promotion.findMany({
        where: { businessId, status: 'ACTIVE', promoCode: null },
        include: promotionInclude,
        orderBy: { id: 'asc' },
      });
    let live = manual ? [] : await codeless();
    if (lock && live.some((p) => p.usageLimit !== null)) {
      // Limited ones are held (in id order) and counted again, as the code's promotion is.
      for (const p of live.filter((x) => x.usageLimit !== null)) {
        await lockRow(tx, 'promotions', businessId, p.id);
      }
      live = await codeless();
    }
    // A promotion with no use left applies to no one.
    const automatic = automaticFor(
      live.filter((p) => p.usageLimit === null || p._count.redemptions < p.usageLimit).map(rulesOf),
      item,
      now,
      isNew,
    );
    let promo: PackageCheckoutQuote['promo'] = null;
    let coded: (PromotionRules & { promoCode: string }) | null = null;
    if (choice.promoCode) {
      const code = choice.promoCode;
      const found = await tx.promotion.findFirst({
        where: { businessId, promoCode: code },
        select: { id: true },
      });
      if (found && lock) await lockRow(tx, 'promotions', businessId, found.id);
      const p = found
        ? await tx.promotion.findFirst({
            where: { businessId, id: found.id },
            include: promotionInclude,
          })
        : null;
      if (!p) {
        promo = {
          code,
          result: 'UNKNOWN_CODE',
          promotion: null,
          timeZone,
          priceCents: baseCents,
          discountCents: null,
          conflict: null,
          scope: [],
        };
      } else {
        const zone = usableTimeZone(timeZone);
        const rules = rulesOf(p);
        const verdict = promotionEligibility(rules, item, now, automatic, isNew);
        // Only real orders use a promotion (redemptions), so a test never meets or moves a limit
        // it did not really reach; it is told the limit is reached exactly as a client would be.
        const result =
          verdict.result === 'APPLIES' &&
          p.usageLimit !== null &&
          p._count.redemptions >= p.usageLimit
            ? 'USAGE_LIMIT_REACHED'
            : verdict.result;
        promo = {
          code,
          result,
          promotion: {
            id: p.id,
            name: p.name,
            startsOn: dayOf(p.startsAt, zone),
            endsOn: dayOf(p.endsAt, zone),
            eligibility: p.eligibility,
            usageLimit: p.usageLimit,
            // R13: the exact start and end, read in the firm's zone.
            startsAt: p.startsAt?.toISOString() ?? null,
            endsAt: p.endsAt?.toISOString() ?? null,
          },
          timeZone,
          priceCents: baseCents,
          discountCents: result === 'APPLIES' ? verdict.discountCents : null,
          conflict: verdict.conflict,
          scope: verdict.result.startsWith('WRONG_') ? await this.scopeOf(tx, businessId, p) : [],
        };
        if (result === 'APPLIES') coded = { ...rules, promoCode: code };
      }
    }
    const promotions = manual ? [] : promotionsToApply(coded, automatic, baseCents);
    // Tax (the lead's rule, Dec 23): the taxable services' share of the package's price, split by
    // their list prices. An add-on taken from a service is taxed as that service is; one written
    // for the package only when every included service is taxable.
    const allTaxable = pkg.items.length > 0 && pkg.items.every((i) => i.service.taxable);
    const drafted: CheckoutLine[] = [
      ...packageLines(
        pkg.name,
        baseCents,
        pkg.items.map((i) => ({
          name: i.service.name,
          listCents: pricedService(i.service).priceCents,
          taxable: i.service.taxable,
        })),
      ),
      ...addOns.map((a) => ({
        name: a.name,
        cents: a.priceCents,
        taxable: a.addOn ? a.addOn.service.taxable : allTaxable,
      })),
    ];
    const rate = drafted.some((l) => l.taxable)
      ? await tx.invoiceTaxRate.findFirst({
          where: { businessId, isDefault: true, archivedAt: null },
          select: { id: true, rateBps: true },
        })
      : null;
    // No default rate: nothing is taxed.
    const lines = rate ? drafted : drafted.map((l) => ({ ...l, taxable: false }));
    const taxableCents = lines.reduce((sum, l) => sum + (l.taxable ? l.cents : 0), 0);
    const totals = checkoutTotals({
      baseCents,
      addOnCents: addOns.map((a) => a.priceCents),
      promotions,
      manual,
      taxableCents,
      taxRateBps: rate?.rateBps ?? 0,
    });
    // One legal issuer: the included services' entity when they share one, else the firm's default.
    const entities = new Set(pkg.items.map((i) => i.service.entityId));
    const [only] = [...entities];
    const entityId =
      entities.size === 1 && only
        ? only
        : ((
            await tx.businessEntity.findFirst({
              where: { businessId, isDefault: true, archivedAt: null },
              select: { id: true },
            })
          )?.id ?? null);
    // A promotion's name is the firm's own: a client reads the code they typed, never the name,
    // another promotion's name or the list of what a code is for.
    const shown = mode === 'test';
    if (promo && !shown) {
      promo = {
        ...promo,
        promotion: promo.promotion ? { ...promo.promotion, name: promo.code } : null,
        conflict: promo.conflict ? { ...promo.conflict, name: 'another discount' } : null,
        scope: [],
      };
    }
    const discounts = shown
      ? totals.discounts
      : totals.discounts.map((d) => ({
          ...d,
          name: d.code ? `Promo code ${d.code}` : 'Promotion',
        }));
    return {
      totals,
      // Only the promotions that really took something off are kept with the order.
      promotions: totals.applied,
      lines,
      taxRateId: rate?.id ?? null,
      entityId,
      quote: {
        packageId: pkg.id,
        packageName: pkg.name,
        baseCents,
        addOns: addOns.map((a) => ({ id: a.id, name: a.name, priceCents: a.priceCents })),
        subtotalCents: totals.subtotalCents,
        discounts,
        discountCents: totals.discountCents,
        taxRateBps: rate?.rateBps ?? 0,
        taxableCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        promo,
        paymentRequired: totals.totalCents > 0,
      },
    };
  }

  /** The names of what a promotion is for. */
  private async scopeOf(tx: TxClient, businessId: string, p: PromotionRow): Promise<string[]> {
    const ids = (pick: (t: PromotionRow['targets'][number]) => string | null) =>
      p.targets.map(pick).filter((x): x is string => !!x);
    const where = (list: string[]) => ({ businessId, id: { in: list } });
    const [categories, services, packages] = await Promise.all([
      tx.serviceCategory.findMany({
        where: where(ids((t) => t.categoryId)),
        select: { name: true },
      }),
      tx.service.findMany({ where: where(ids((t) => t.serviceId)), select: { name: true } }),
      tx.servicePackage.findMany({
        where: where(ids((t) => t.packageId)),
        select: { name: true },
      }),
    ]);
    return [...categories, ...services, ...packages]
      .map((r) => r.name)
      .sort((a, b) => a.localeCompare(b));
  }

  /**
   * The order's invoice: the package's line (one for each included service when only some are
   * taxable) and one for each add-on, the discount with its reason, and the firm's default tax
   * rate on the taxable lines. With something to pay it is issued now, due today, for the client's
   * Pay Now. With nothing to pay the database does not issue an invoice, so it is closed with that
   * reason for staff and the order stands as its record; it was never issued, so the client's
   * invoices never list it (`myInvoiceStatus`).
   */
  private async makeInvoice(
    tx: TxClient,
    businessId: string,
    clientId: string,
    priced: Priced,
    discountReason: string | null,
    now: Date,
  ): Promise<{ id: string; taxCents: number; totalCents: number }> {
    const { quote } = priced;
    const where = (id: string) => ({ businessId_id: { businessId, id } });
    const { id } = await tx.invoice.create({
      data: { businessId, clientId, number: await this.invoices.nextNumber(tx, businessId) },
      select: { id: true },
    });
    await tx.invoiceLine.createMany({
      data: priced.lines.map((line, i) => ({
        businessId,
        invoiceId: id,
        description: line.name,
        itemName: line.name,
        unitAmountCents: line.cents,
        taxable: line.taxable,
        sortOrder: i,
      })),
    });
    const { today } = await firmToday(tx, businessId);
    await tx.invoice.update({
      where: where(id),
      data: {
        entityId: priced.entityId,
        taxRateId: priced.taxRateId,
        discountType: 'FIXED',
        discountCents: quote.discountCents,
        discountReason: quote.discountCents > 0 ? discountReason : null,
        dueOn: toDate(today),
        paymentTerms: 'due_on_receipt',
        // Invoices Review 3 R16: the firm's Default memo is printed on every new invoice.
        notesToClient: await defaultMemo(tx, businessId),
        // The client is in the checkout: the order's page shows it, no email goes out here.
        emailClient: false,
      },
    });
    const made = await tx.invoice.findUniqueOrThrow({
      where: where(id),
      select: { number: true, taxCents: true, totalCents: true },
    });
    await tx.invoice.update({
      where: where(id),
      data:
        made.totalCents > 0
          ? { status: 'OPEN', issuedAt: now }
          : {
              status: 'CANCELED',
              canceledAt: now,
              cancelReason: 'Nothing to pay: a $0 package order.',
            },
    });
    await this.audit.logIn(
      tx,
      'invoice.created',
      { type: 'invoice', id },
      {
        clientId,
        number: made.number,
        totalCents: made.totalCents,
        lines: priced.lines.length,
        packageOrder: true,
        ...(made.totalCents > 0 ? { opened: true } : { closed: 'nothing_to_pay' }),
      },
    );
    return { id, taxCents: made.taxCents, totalCents: made.totalCents };
  }
}
