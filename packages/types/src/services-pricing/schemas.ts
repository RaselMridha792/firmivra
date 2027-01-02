import { z } from 'zod';
import { CalendarDate } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import { ServiceKind } from '../db-enums.js';

// Services & Pricing (R43 contract, for Arfan's screens): the services list with its five tabs
// (Active, Inactive, Service Categories, Package Builder, Discounts & Promotions), Add / Edit
// Service, the Package Builder with its service picker, categories and promotions. Designs:
// docs/mockups/firm-workspace/services-and-pricing/source/. Brief:
// docs/work/briefs/services-pricing-contract.md.
// A service here is the firm's existing `services` row (R0: name, description, kind, billing
// interval, archived), extended with pricing (to build). Firm routes under /api/v1/business
// (`@Access('SERVICES_PRICING')`): everyone at the firm with view reads; Owner and Admin (or the
// grid's Manage) change. Money is integer cents of the firm's currency; totals and savings are
// worked out by the API and checked again on save. Editing a price never changes invoices,
// engagements or payments already made: they keep their own snapshot. Every price, status,
// package-content and promotion change is audited with old and new values.
// Responses are plain objects; requests are strict.

const DateTime = z.iso.datetime({ offset: true });
const Cents = z.number().int().min(0).max(99_999_999_999);

export const CatalogServiceId = z.uuid();
export const ServiceCategoryId = z.uuid();
export const ServicePackageId = z.uuid();
export const PromotionId = z.uuid();

/** DRAFT is not sellable; INACTIVE is off sale but kept; ARCHIVED is hidden from both lists. */
export const CatalogStatus = z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']);
export type CatalogStatus = z.infer<typeof CatalogStatus>;

export const PricingType = z.enum(['FIXED', 'STARTING_AT', 'HOURLY', 'CUSTOM_QUOTE', 'RECURRING']);
export type PricingType = z.infer<typeof PricingType>;

export const BillingFrequency = z.enum([
  'ONE_TIME',
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'QUARTERLY',
  'SEMIANNUAL',
  'ANNUAL',
]);
export type BillingFrequency = z.infer<typeof BillingFrequency>;

/** An approved icon key (the screen maps it to a Phosphor icon); uploads are not designed. */
export const CatalogIcon = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Choose an icon');

export const CategoryRef = z.object({
  id: z.uuid(),
  name: z.string(),
  /** A token name for the category chip ("info", "purple", "success", "warning"). */
  tone: z.string().nullable(),
});
export type CategoryRef = z.infer<typeof CategoryRef>;

/** How a price reads: "$99.00+", "$75.00/hour", "Quote required", "$199.00 / month". */
export const PriceDisplay = z.object({
  type: PricingType,
  /** The service's price: with ADDITIVE line items, the base plus the lines. Null for CUSTOM_QUOTE. */
  amountCents: z.number().int().nullable(),
  frequency: BillingFrequency.nullable(),
});
export type PriceDisplay = z.infer<typeof PriceDisplay>;

// ---------- Services list ----------

export const ServiceSort = z.enum(['name', 'category', 'price', 'status', 'updated']);

/** GET /business/catalog/services: the Active / Inactive tabs and the package service picker. */
export const CatalogServicesQuery = z.strictObject({
  status: z.enum(['active', 'inactive', 'draft', 'archived', 'all']).optional().default('active'),
  search: SearchText.optional(),
  categoryId: z.uuid().optional(),
  pricingType: PricingType.optional(),
  sort: ServiceSort.optional().default('name'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(8),
});
export type CatalogServicesQuery = z.input<typeof CatalogServicesQuery>;

/** One row (Service Name with icon and short description, Category, Pricing, Status, Last Updated). */
export const CatalogServiceRow = z.object({
  id: z.uuid(),
  /** Null uses the firm's default invoice identity. */
  entityId: z.uuid().nullable().default(null),
  name: z.string(),
  shortDescription: z.string().nullable(),
  icon: z.string().nullable(),
  category: CategoryRef.nullable(),
  price: PriceDisplay,
  status: CatalogStatus,
  /**
   * The existing service kind (Begin Online, engagements); OTHER for new kinds of work. On the row
   * so a module's plan choice lists its own services (Payroll, Bookkeeping: SH9).
   */
  kind: ServiceKind,
  /** False when any current or historical record links to this service. */
  deletable: z.boolean().optional(),
  updatedAt: DateTime,
  updatedBy: z.string().nullable(),
});
export type CatalogServiceRow = z.infer<typeof CatalogServiceRow>;

export const CatalogServicePage = z.object({
  items: z.array(CatalogServiceRow).max(100),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type CatalogServicePage = z.infer<typeof CatalogServicePage>;

/** GET /business/catalog/summary: Total, Active, Inactive, Categories, Active Promotions. */
export const CatalogSummary = z.object({
  total: z.number().int(),
  active: z.number().int(),
  inactive: z.number().int(),
  draft: z.number().int(),
  categories: z.number().int(),
  activePromotions: z.number().int(),
  packages: z.number().int(),
});
export type CatalogSummary = z.infer<typeof CatalogSummary>;

// ---------- One service (Add / Edit Service) ----------

export const ServiceLineItem = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  quantity: z.number(),
  rateCents: z.number().int(),
  /** quantity x rate, worked out by the API. */
  totalCents: z.number().int(),
});
export type ServiceLineItem = z.infer<typeof ServiceLineItem>;

export const ServiceAddOn = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: z.number().int(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  clientSelectable: z.boolean(),
  /** An existing service this add-on sells, where linked. */
  linkedServiceId: z.uuid().nullable(),
});
export type ServiceAddOn = z.infer<typeof ServiceAddOn>;

/** GET /business/catalog/services/{id}. */
export const CatalogService = CatalogServiceRow.extend({
  /** Invoices Review 2 I-N01: the plans offered, by name (e.g. Starter, Growth, Premium). */
  packageNames: z.array(z.string()),
  fullDescription: z.string().nullable(),
  basePriceCents: z.number().int().nullable(),
  billingFrequency: BillingFrequency.nullable(),
  taxable: z.boolean(),
  requireClientApproval: z.boolean(),
  /**
   * Appointments Review 4 (R10): the service's client agreement is turned off, so its intakes
   * submit without signing (portal, secure link and Begin Online), even with the firm's Require
   * Signature on. false: clients sign the agreements that apply (Settings > Legal).
   */
  agreementOff: z.boolean(),
  included: z.array(z.string()),
  notIncluded: z.array(z.string()),
  lineItems: z.array(ServiceLineItem),
  /**
   * INCLUDED: the line items explain the base price (never charged twice). ADDITIVE: the total is
   * the base price plus the line items ($100.50 and a $75.00 line make $175.50). "Total Price" on
   * the form follows this.
   */
  lineItemsMode: z.enum(['INCLUDED', 'ADDITIVE']),
  /** What the service costs (see `lineItemsMode`); null for CUSTOM_QUOTE. */
  totalPriceCents: z.number().int().nullable(),
  addOns: z.array(ServiceAddOn),
  /** Staff only; never in the client preview, portal, website or invoices. */
  internalNotes: z.string().nullable(),
  createdAt: DateTime,
  version: z.string(),
});
export type CatalogService = z.infer<typeof CatalogService>;

const LineItemInput = z.strictObject({
  /** Leave out for a new line. */
  id: z.uuid().optional(),
  name: text(120),
  description: clearable(text(300)),
  quantity: z.number().positive().max(10_000).default(1),
  rateCents: Cents,
});

const AddOnInput = z.strictObject({
  id: z.uuid().optional(),
  name: text(120),
  description: clearable(text(300)),
  priceCents: Cents,
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  clientSelectable: z.boolean().default(true),
  linkedServiceId: z.uuid().nullable().optional(),
});

const serviceFields = {
  name: text(120),
  /** The legal invoice identity for this service; null keeps the firm's identity. */
  entityId: z.uuid().nullable().optional(),
  /** Needed to activate; a draft may leave it empty (Octavia's review S2). */
  categoryId: clearable(z.uuid()),
  /** Needed to activate; a draft may leave it empty (S2). */
  shortDescription: clearable(text(300)),
  icon: CatalogIcon.nullable().optional(),
  kind: ServiceKind.optional(),
  pricingType: PricingType,
  /** Required unless CUSTOM_QUOTE. */
  basePriceCents: Cents.nullable().optional(),
  /** Required for RECURRING. */
  billingFrequency: BillingFrequency.nullable().optional(),
  taxable: z.boolean().optional(),
  requireClientApproval: z.boolean().optional(),
  /** Appointments Review 4 (R10): see CatalogService.agreementOff. Left out on create: false. */
  agreementOff: z.boolean().optional(),
  fullDescription: clearable(text(1000, 'many')),
  included: z.array(text(200)).max(30).optional(),
  notIncluded: z.array(text(200)).max(30).optional(),
  lineItems: z.array(LineItemInput).max(50).optional(),
  lineItemsMode: z.enum(['INCLUDED', 'ADDITIVE']).optional(),
  addOns: z.array(AddOnInput).max(30).optional(),
  internalNotes: clearable(text(500, 'many')),
};

const priced = (b: {
  pricingType?: PricingType;
  basePriceCents?: number | null;
  billingFrequency?: string | null;
}) =>
  b.pricingType === undefined ||
  b.pricingType === 'CUSTOM_QUOTE' ||
  (b.basePriceCents !== undefined && b.basePriceCents !== null);
const recurring = (b: { pricingType?: PricingType; billingFrequency?: string | null }) =>
  b.pricingType !== 'RECURRING' || (b.billingFrequency ?? 'ONE_TIME') !== 'ONE_TIME';

/**
 * Save & Activate needs what a service needs to be sold; Save as Draft keeps unfinished work (S2).
 * The API checks the same on activation (400 ACTIVATION_INCOMPLETE), and on any change to a live
 * service.
 */
const activatable = (
  b: {
    activate?: boolean;
    categoryId?: string | null;
    shortDescription?: string | null;
    pricingType?: PricingType;
    basePriceCents?: number | null;
    billingFrequency?: string | null;
  },
  ctx: z.RefinementCtx,
) => {
  if (!b.activate) return;
  const gap = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', message, path: [path] });
  if (!b.categoryId) gap('categoryId', 'Choose a category');
  if (!b.shortDescription) gap('shortDescription', 'Enter a short description');
  if (!priced(b)) gap('basePriceCents', 'Enter the base price');
  if (!recurring(b)) gap('billingFrequency', 'Choose how often it bills');
};

/**
 * POST /business/catalog/services: Save as Draft (`activate: false`) or Save & Activate.
 * A draft needs only its name and pricing type; activating needs every required field (above).
 * A name already used is 409 DUPLICATE_NAME unless `allowDuplicateName`.
 */
export const CreateCatalogServiceRequest = z
  .strictObject({
    ...serviceFields,
    activate: z.boolean().default(false),
    allowDuplicateName: z.boolean().optional(),
  })
  .superRefine(activatable);
export type CreateCatalogServiceRequest = z.input<typeof CreateCatalogServiceRequest>;

/**
 * PATCH /business/catalog/services/{id}: only the fields sent change; same id, same history. A
 * draft keeps unfinished work (S2); a live service keeps everything it needs to be sold (400
 * ACTIVATION_INCOMPLETE).
 */
export const UpdateCatalogServiceRequest = z
  .strictObject(serviceFields)
  .partial()
  .extend({
    version: z.string().min(1).max(100),
    allowDuplicateName: z.boolean().optional(),
  });
export type UpdateCatalogServiceRequest = z.input<typeof UpdateCatalogServiceRequest>;

/** Row menu > View Usage. */
export const ServiceUsage = z.object({
  packages: z.array(z.object({ id: z.uuid(), name: z.string(), status: CatalogStatus })),
  activeEngagements: z.number().int(),
  openInvoices: z.number().int(),
  appointmentTypes: z.number().int(),
  appointments: z.number().int().default(0),
  appointmentTimes: z
    .array(z.object({ id: z.uuid(), startsAt: DateTime, typeName: z.string().nullable() }))
    .default([]),
  automations: z.number().int(),
  automationNames: z.array(z.string()).default([]),
  /** False when anything ever used it: Delete is refused, Archive instead. */
  deletable: z.boolean(),
});
export type ServiceUsage = z.infer<typeof ServiceUsage>;

// ---------- Categories ----------

export const ServiceCategory = CategoryRef.extend({
  description: z.string().nullable(),
  icon: z.string().nullable(),
  sortOrder: z.number().int(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  serviceCount: z.number().int(),
});
export type ServiceCategory = z.infer<typeof ServiceCategory>;

export const ServiceCategoryList = z.object({ items: z.array(ServiceCategory) });
export type ServiceCategoryList = z.infer<typeof ServiceCategoryList>;

export const SaveServiceCategoryRequest = z.strictObject({
  name: text(60),
  description: clearable(text(300)),
  icon: CatalogIcon.nullable().optional(),
  tone: z.enum(['info', 'purple', 'success', 'warning', 'danger', 'neutral']).nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
export type SaveServiceCategoryRequest = z.input<typeof SaveServiceCategoryRequest>;

/** Reorder: every category id in the new order. */
export const ReorderCategoriesRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) });
export type ReorderCategoriesRequest = z.input<typeof ReorderCategoriesRequest>;

/** Merge: move every service of this category into `intoId`, then deactivate this one. */
export const MergeCategoryRequest = z.strictObject({ intoId: z.uuid() });
export type MergeCategoryRequest = z.input<typeof MergeCategoryRequest>;

// ---------- Packages (Package Builder) ----------

export const DiscountType = z.enum(['NONE', 'PERCENTAGE', 'FIXED']);
export type DiscountType = z.infer<typeof DiscountType>;

/**
 * Services & Pricing Review Two R1-R3: why a package discount cannot work. A discount is never
 * negative; a percentage is at most 100%; a fixed amount is at most the included services' total
 * (a $0 package is fine). Saves refuse one (400 INVALID_DISCOUNT, nothing stored); reads report a
 * stored one instead of failing, so one package never stops a list or page from loading.
 */
export const DiscountProblem = z.enum(['NEGATIVE', 'OVER_100', 'MORE_THAN_TOTAL']);
export type DiscountProblem = z.infer<typeof DiscountProblem>;

export const PackageService = z.object({
  serviceId: z.uuid(),
  name: z.string(),
  icon: z.string().nullable(),
  category: CategoryRef.nullable(),
  /** The service's current price, its `totalPriceCents`; null for CUSTOM_QUOTE. */
  individualPriceCents: z.number().int().nullable(),
  pricingType: PricingType,
  /**
   * How often a RECURRING service bills, so its price reads "$100.00 per month" (R4). Null when an
   * older API leaves it out during a rolling deploy, so the package still parses.
   */
  billingFrequency: BillingFrequency.nullable().default(null),
  /** "Included in Package": only included services count in the comparison value. */
  included: z.boolean(),
  /** The service is no longer active: replace or remove it before activating. */
  inactive: z.boolean(),
});
export type PackageService = z.infer<typeof PackageService>;

export const PackageAddOn = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: z.number().int(),
  /** Ticked: offered with this package. */
  offered: z.boolean(),
  linkedServiceId: z.uuid().nullable(),
});
export type PackageAddOn = z.infer<typeof PackageAddOn>;

/** The Package Pricing panel, worked out by the API. */
export const PackagePricing = z.object({
  /**
   * "Total of Selected Services": the included services' individual prices; optional services
   * and add-ons never count. Null when an included service needs a quote: the comparison is
   * unavailable, never $0, and so is a price worked out from a discount.
   */
  totalSelectedCents: z.number().int().nullable(),
  packagePriceCents: z.number().int().nullable(),
  discountType: DiscountType,
  /** Basis points for PERCENTAGE (2000 = 20%), cents for FIXED, null for NONE. */
  discountValue: z.number().int().nullable(),
  /** "Client Savings: $140.00 (20%)"; null when it cannot be guaranteed. */
  savingsCents: z.number().int().nullable(),
  savingsPercent: z.number().nullable(),
  /** A Starting At, Hourly or Custom Quote service is included: savings are an estimate. */
  variablePrice: z.boolean(),
  /** A Custom Quote service is included: no total and no savings ("Quote required"). */
  quoteRequired: z.boolean(),
  /**
   * R1: a stored discount that no longer works (its services now cost less, or it was saved
   * before saves checked it): the package still loads, its worked-out price is unknown, and Edit
   * asks for the discount to be fixed. Null when the discount is fine.
   */
  discountProblem: DiscountProblem.nullable().default(null),
  /**
   * Q1 (decided Nov 19, "a typed price wins"): where the package price comes from. TYPED, a price
   * the firm entered (any discount then changes nothing; the form turns it off); DISCOUNT, worked
   * out from the discount (also a live package's price stored from it, while it still matches);
   * null, no price yet.
   */
  priceFrom: z.enum(['TYPED', 'DISCOUNT']).nullable().default(null),
});
export type PackagePricing = z.infer<typeof PackagePricing>;

export const ServicePackageRow = z.object({
  id: z.uuid(),
  name: z.string(),
  shortDescription: z.string().nullable(),
  icon: z.string().nullable(),
  category: CategoryRef.nullable(),
  status: CatalogStatus,
  serviceCount: z.number().int(),
  packagePriceCents: z.number().int().nullable(),
  savingsCents: z.number().int().nullable(),
  /** Its public page is open to clients now (`PublicLinkState` LIVE): Company Links, PRF-B5. */
  linkLive: z.boolean().optional(),
  updatedAt: DateTime,
});
export type ServicePackageRow = z.infer<typeof ServicePackageRow>;

export const ServicePackageList = z.object({ items: z.array(ServicePackageRow) });
export type ServicePackageList = z.infer<typeof ServicePackageList>;

/**
 * GET /business/catalog/packages by status (Octavia's review S4): `archived` and `all` reach the
 * archived packages, for Restore. Without one, every package not archived (the pickers' list).
 */
export const CatalogPackagesQuery = z.strictObject({
  status: z.enum(['active', 'inactive', 'draft', 'archived', 'all']).optional(),
});
export type CatalogPackagesQuery = z.input<typeof CatalogPackagesQuery>;

/** GET /business/catalog/packages/{id}. */
export const ServicePackage = ServicePackageRow.extend({
  services: z.array(PackageService),
  pricing: PackagePricing,
  addOns: z.array(PackageAddOn),
  visibleToClients: z.boolean(),
  allowClientAddOns: z.boolean(),
  displayOnWebsite: z.boolean(),
  /**
   * S12 (decided Nov 19): the package's Booking type, one of the firm's appointment types; the
   * public page's Book opens its booking. `bookable` is false while the type is archived or not
   * booked online, when the page keeps its sign-in and contact path.
   */
  bookingType: z
    .object({ id: z.uuid(), name: z.string(), bookable: z.boolean() })
    .nullable()
    .default(null),
  internalNotes: z.string().nullable(),
  version: z.string(),
});
export type ServicePackage = z.infer<typeof ServicePackage>;

/** Live references to consider before a package is deactivated or archived. */
export const ServicePackageUsage = z.object({
  services: z.array(z.object({ id: z.uuid(), name: z.string() })).default([]),
  bookingTypeName: z.string().nullable().default(null),
  upcomingAppointments: z.number().int().default(0),
  appointmentTimes: z.array(z.object({ id: z.uuid(), startsAt: DateTime })).default([]),
  automations: z.number().int().default(0),
  automationNames: z.array(z.string()).default([]),
});
export type ServicePackageUsage = z.infer<typeof ServicePackageUsage>;

const packageFields = {
  name: text(120),
  categoryId: z.uuid(),
  shortDescription: text(200),
  icon: CatalogIcon.nullable().optional(),
  services: z
    .array(z.strictObject({ serviceId: z.uuid(), included: z.boolean().default(true) }))
    .max(30)
    .refine(
      (list) => new Set(list.map((s) => s.serviceId)).size === list.length,
      'Add each service once',
    )
    .optional(),
  packagePriceCents: Cents.nullable().optional(),
  discountType: DiscountType.optional(),
  /** R2: never negative; a percentage at most 10000 (100%), checked with its type below. */
  discountValue: z
    .number()
    .int()
    .min(0, 'The discount cannot be negative')
    .max(100_000_000)
    .nullable()
    .optional(),
  addOns: z
    .array(
      z.strictObject({
        id: z.uuid().optional(),
        name: text(120),
        description: clearable(text(300)),
        priceCents: Cents,
        offered: z.boolean().default(true),
        linkedServiceId: z.uuid().nullable().optional(),
      }),
    )
    .max(30)
    .optional(),
  visibleToClients: z.boolean().optional(),
  allowClientAddOns: z.boolean().optional(),
  displayOnWebsite: z.boolean().optional(),
  /** S12: the Booking type (one of the firm's appointment types not archived); null for none. */
  appointmentTypeId: z.uuid().nullable().optional(),
  internalNotes: clearable(text(500, 'many')),
};

/** R2: a percentage discount is at most 100%, named on its own field. */
const percentAtMost100 = (
  p: { discountType?: DiscountType | undefined; discountValue?: number | null | undefined },
  ctx: z.RefinementCtx,
) => {
  if (p.discountType === 'PERCENTAGE' && (p.discountValue ?? 0) > 10_000)
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Use at most 100%' });
};

/** POST /business/catalog/packages: Save as Draft or Save & Activate. */
export const CreateServicePackageRequest = z
  .strictObject({
    ...packageFields,
    activate: z.boolean().default(false),
  })
  .superRefine(percentAtMost100);
export type CreateServicePackageRequest = z.input<typeof CreateServicePackageRequest>;

export const UpdateServicePackageRequest = z
  .strictObject(packageFields)
  .partial()
  .extend({ version: z.string().min(1).max(100) })
  .superRefine(percentAtMost100);
export type UpdateServicePackageRequest = z.input<typeof UpdateServicePackageRequest>;

/** POST /business/catalog/packages/pricing: the pricing panel for unsaved values (no save). */
export const PackagePricingRequest = z.strictObject({
  services: z.array(z.strictObject({ serviceId: z.uuid(), included: z.boolean() })).max(30),
  packagePriceCents: Cents.nullable(),
  discountType: DiscountType,
  discountValue: z.number().int().min(0).max(100_000_000).nullable(),
});
export type PackagePricingRequest = z.input<typeof PackagePricingRequest>;

// ---------- Discounts & Promotions ----------

export const PromotionStatus = z.enum(['DRAFT', 'SCHEDULED', 'ACTIVE', 'EXPIRED', 'INACTIVE']);
export type PromotionStatus = z.infer<typeof PromotionStatus>;

export const Promotion = z.object({
  id: z.uuid(),
  name: z.string(),
  discountType: z.enum(['PERCENTAGE', 'FIXED']),
  /** Basis points for PERCENTAGE, cents for FIXED. */
  value: z.number().int(),
  appliesTo: z.enum(['ALL', 'CATEGORIES', 'SERVICES', 'PACKAGES']),
  targetIds: z.array(z.uuid()),
  /** Exact start/end instants in addition to the legacy calendar-day fields. */
  startsAt: DateTime.nullable().optional(),
  endsAt: DateTime.nullable().optional(),
  startsOn: CalendarDate.nullable(),
  endsOn: CalendarDate.nullable(),
  eligibility: z.enum(['ALL_CLIENTS', 'NEW_CLIENTS', 'EXISTING_CLIENTS']),
  promoCode: z.string().nullable(),
  stackable: z.boolean(),
  status: PromotionStatus,
  usageCount: z.number().int(),
  /**
   * Review 3 R9: test orders that tried this promotion. They are counted apart: never part of
   * `usageCount` and never against the limit. Default keeps older API servers compatible.
   */
  testUsageCount: z.number().int().default(0),
  /** Null means unlimited. Default keeps a rolling deploy compatible with older API servers. */
  usageLimit: z.number().int().positive().nullable().default(null),
  updatedAt: DateTime,
});
export type Promotion = z.infer<typeof Promotion>;

export const PromotionList = z.object({ items: z.array(Promotion) });
export type PromotionList = z.infer<typeof PromotionList>;

export const SavePromotionRequest = z
  .strictObject({
    name: text(120),
    discountType: z.enum(['PERCENTAGE', 'FIXED']),
    value: z.number().int().positive(),
    appliesTo: z.enum(['ALL', 'CATEGORIES', 'SERVICES', 'PACKAGES']),
    targetIds: z.array(z.uuid()).max(100).default([]),
    startsAt: DateTime.nullable().optional(),
    endsAt: DateTime.nullable().optional(),
    startsOn: CalendarDate.nullable().optional(),
    endsOn: CalendarDate.nullable().optional(),
    eligibility: z.enum(['ALL_CLIENTS', 'NEW_CLIENTS', 'EXISTING_CLIENTS']).default('ALL_CLIENTS'),
    promoCode: clearable(
      z.string().regex(/^[A-Z0-9-]{3,30}$/, 'Use 3 to 30 capitals, digits or -'),
    ),
    stackable: z.boolean().default(false),
    /** Null clears the cap; omitted by older clients so an existing cap stays unchanged. */
    usageLimit: z.number().int().min(1).max(2_147_483_647).nullable().optional(),
    activate: z.boolean().default(false),
  })
  .refine((p) => p.discountType !== 'PERCENTAGE' || p.value <= 10_000, {
    message: 'Use at most 100%',
    path: ['value'],
  })
  .refine((p) => p.appliesTo === 'ALL' || p.targetIds.length > 0, {
    message: 'Choose what it applies to',
    path: ['targetIds'],
  })
  .refine((p) => !p.startsOn || !p.endsOn || p.startsOn <= p.endsOn, {
    message: 'End after the start',
    path: ['endsOn'],
  })
  .refine((p) => !p.startsAt || !p.endsAt || p.startsAt <= p.endsAt, {
    message: 'End after the start',
    path: ['endsAt'],
  });
export type SavePromotionRequest = z.input<typeof SavePromotionRequest>;

/**
 * Services & Pricing Review Two R9/R13 (decided Nov 19): "Check a Code", staff only. Whether a
 * promo code applies to one of the firm's services or packages today, and if not, the one exact
 * reason. Nothing is ordered, charged or added to the usage count; existing redemptions may exhaust
 * a limited code.
 * 404 for another firm's or an unknown item.
 */
export const CheckPromotionCodeRequest = z.strictObject({
  code: z
    .string()
    .trim()
    .min(1, 'Enter the code')
    .max(30, 'Use at most 30 characters')
    .transform((code) => code.toUpperCase()),
  itemType: z.enum(['SERVICE', 'PACKAGE']),
  itemId: z.uuid(),
});
export type CheckPromotionCodeRequest = z.input<typeof CheckPromotionCodeRequest>;

/**
 * A code is checked for existence, live dates, item scope, who the client is (at checkout only:
 * a check with no client never answers NEW_CLIENTS_ONLY or EXISTING_CLIENTS_ONLY), stacking and an
 * exhausted real-redemption limit, in that order. Otherwise it applies.
 */
export const PromotionCheckResult = z.enum([
  'APPLIES',
  'UNKNOWN_CODE',
  'NOT_ACTIVE',
  'NOT_STARTED',
  'EXPIRED',
  'WRONG_CATEGORY',
  'WRONG_SERVICE',
  'WRONG_PACKAGE',
  /** The code is for new clients, and this client is not new to the firm. */
  'NEW_CLIENTS_ONLY',
  /** The code is for existing clients, and this client is new to the firm. */
  'EXISTING_CLIENTS_ONLY',
  'DOES_NOT_STACK',
  'USAGE_LIMIT_REACHED',
]);
export type PromotionCheckResult = z.infer<typeof PromotionCheckResult>;

export const PromotionCodeCheck = z.object({
  result: PromotionCheckResult,
  /** The promotion with the code; null for UNKNOWN_CODE. */
  promotion: z
    .object({
      id: z.uuid(),
      name: z.string(),
      startsOn: CalendarDate.nullable(),
      endsOn: CalendarDate.nullable(),
      /** Who may use it; the check has no client, so it is shown, not decided. */
      eligibility: z.enum(['ALL_CLIENTS', 'NEW_CLIENTS', 'EXISTING_CLIENTS']),
      usageLimit: z.number().int().positive().nullable().default(null),
      /**
       * Review 3 R13: the exact start and end, so "not started" and "expired" can say the date
       * and the time in the firm's zone. Defaults keep older API servers compatible.
       */
      startsAt: DateTime.nullable().default(null),
      endsAt: DateTime.nullable().default(null),
    })
    .nullable(),
  /** The firm's time zone (IANA), for the start and end above; null from an older API server. */
  timeZone: z.string().nullable().default(null),
  /** The item's current price; null when it is quoted. */
  priceCents: z.number().int().nullable(),
  /** APPLIES: the amount off that price, never more than it; null while the price is a quote. */
  discountCents: z.number().int().nullable(),
  /** DOES_NOT_STACK: the promotion that already applies and does not combine. */
  conflict: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** WRONG_*: what the code is for, by name. */
  scope: z.array(z.string()),
});
export type PromotionCodeCheck = z.infer<typeof PromotionCodeCheck>;

export const CatalogErrorCode = z.enum([
  /** 409: the name is used by another service or package; resend with allowDuplicateName. */
  'DUPLICATE_NAME',
  /** 400: a required field is missing for activation (the message names it). */
  'ACTIVATION_INCOMPLETE',
  /** 409: used by packages, engagements or invoices: deactivate or archive instead. */
  'IN_USE',
  /** 409: the category is inactive: choose another. */
  'CATEGORY_INACTIVE',
  /** 409: the package holds an inactive service: replace or remove it first. */
  'PACKAGE_HAS_INACTIVE_SERVICE',
  /** 400: a discount that cannot work (negative, over 100%, more than the services cost); nothing is stored. */
  'INVALID_DISCOUNT',
  /**
   * 409: the promotion overlaps another one that does not stack, in time and in what it covers
   * (Review Two Y3: never a taken code). `details` name the other promotion on `startsOn`.
   */
  'PROMOTION_CONFLICT',
  /** 409: another promotion of the firm already uses this promo code (Y3); on `promoCode`. */
  'PROMO_CODE_TAKEN',
  /** 409: someone saved it after it was loaded. */
  'SAVE_CONFLICT',
]);
export type CatalogErrorCode = z.infer<typeof CatalogErrorCode>;
