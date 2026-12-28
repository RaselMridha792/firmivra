import { z } from 'zod';
import { Email } from '../auth/schemas.js';
import { Phone } from '../client-auth/schemas.js';
import { text } from '../clients/text.js';

/*
 * The public website's forms (FIR-70 H08, H11, H12, H13): a signed-out visitor sends a question,
 * an inquiry, a support request, a callback request or a custom-integration request. Each is kept
 * as one `website_inquiries` row (platform data, no firm), and Super Admin reads them in Leads &
 * CRM > Website Inquiries; integration requests also show in Integrations > Requests.
 */

/**
 * `text()` plus what the table's `platform_text_ok` refuses that `text()` lets through: the soft
 * hyphen, U+034F, U+17B4, U+17B5 and the line and paragraph separators; and a value made only of
 * spaces, joiners, direction marks or variation selectors. Without it those would answer 500.
 */
// Code points, not a regex character class: U+034F and the variation selectors combine.
const STORED_REFUSED = new Set([0x00ad, 0x034f, 0x17b4, 0x17b5, 0x2028, 0x2029]);
const BLANK = new Set([0x00a0, 0x1680, 0x202f, 0x205f, 0x2800, 0x3000]);
const blank = (c: number) =>
  BLANK.has(c) || (c >= 0x2000 && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f);
const codePoints = (v: string) => Array.from(v, (ch) => ch.codePointAt(0) ?? 0);
const stored = (max: number, lines: 'one' | 'many', empty: string) =>
  text(max, lines, empty)
    .refine(
      (v) => !codePoints(v).some((c) => STORED_REFUSED.has(c)),
      'Remove the special characters',
    )
    .refine(
      (v) => Array.from(v).some((ch) => !/\s/u.test(ch) && !blank(ch.codePointAt(0) ?? 0)),
      empty,
    );

/** An optional field: empty is none. */
const optional = <S extends z.ZodType<unknown, string>>(schema: S) =>
  z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.union([z.undefined(), schema]))
    .optional();

const Name = stored(120, 'one', 'Enter your name');
/** The forms' message boxes hold 2,000 characters (the integration details 1,000). */
const Message = (empty: string, max = 2000) => stored(max, 'many', empty);
/** A field people never see: bots fill it. Filled, the request is answered but not kept. */
const Honeypot = z.string().max(200).optional();

/** The Contact form's topics, in the design's order and wording. */
export const CONTACT_TOPICS = {
  general: 'General inquiry',
  vision: 'The Firmivra platform',
  'firm-fit': 'Your firm’s needs',
  pricing: 'Packages & pricing',
  demo: 'Product demo',
} as const;
export const ContactTopic = z.enum(
  Object.keys(CONTACT_TOPICS) as [keyof typeof CONTACT_TOPICS, ...(keyof typeof CONTACT_TOPICS)[]],
  { error: 'Choose a topic' },
);
export type ContactTopic = z.infer<typeof ContactTopic>;

/** Help & Support's request categories (H13), in the design's order and wording. */
export const SUPPORT_CATEGORIES = {
  'getting-started': 'Getting started',
  'account-access': 'Account access',
  workspace: 'Workspace',
  billing: 'Billing',
  'technical-help': 'Technical help',
} as const;
export const SupportRequestCategory = z.enum(
  Object.keys(SUPPORT_CATEGORIES) as [
    keyof typeof SUPPORT_CATEGORIES,
    ...(keyof typeof SUPPORT_CATEGORIES)[],
  ],
  { error: 'Choose a topic' },
);
export type SupportRequestCategory = z.infer<typeof SupportRequestCategory>;

/** Request a Call's preferred time (H12); none is "No preference". */
export const CALLBACK_TIMES = { morning: 'Morning', afternoon: 'Afternoon' } as const;
export const CallbackTime = z.enum(['morning', 'afternoon']);
export type CallbackTime = z.infer<typeof CallbackTime>;

/** FAQ > Ask a Question (H11). */
export const FaqQuestionInquiry = z.strictObject({
  kind: z.literal('FAQ_QUESTION'),
  name: Name,
  email: Email,
  phone: optional(Phone),
  message: Message('Enter your question'),
  website: Honeypot,
});

/** Contact Us > Email us, the contact form (H12). */
export const ContactInquiry = z.strictObject({
  kind: z.literal('CONTACT'),
  name: Name,
  firmName: optional(stored(160, 'one', 'Enter your firm')),
  email: Email,
  topic: ContactTopic,
  message: Message('Enter your message'),
  website: Honeypot,
});

/** Help & Support > Request Support (H13): kept as a contact inquiry, topic "Support: …". */
export const SupportInquiry = z.strictObject({
  kind: z.literal('SUPPORT'),
  category: SupportRequestCategory,
  name: Name,
  email: Email,
  message: Message('Enter your question'),
  website: Honeypot,
});

/** Contact Us > Request a Call (H12). */
export const CallbackInquiry = z.strictObject({
  kind: z.literal('CALLBACK'),
  name: Name,
  phone: Phone,
  email: optional(Email),
  preferredTime: CallbackTime.optional(),
  website: Honeypot,
});

/** The table keeps a product website of at most 255 characters after the scheme. */
const WebsiteUrl = z
  .string()
  .max(263, 'Use at most 255 characters after https://')
  .regex(/^https?:\/\/\S{1,255}$/, 'Enter a website starting with https://')
  .pipe(z.url({ protocol: /^https?$/, error: 'Enter a website starting with https://' }));

/** Home > Request a Custom Integration (H08). */
export const IntegrationRequestInquiry = z
  .strictObject({
    kind: z.literal('INTEGRATION_REQUEST'),
    firstName: stored(100, 'one', 'Enter your first name'),
    lastName: stored(100, 'one', 'Enter your last name'),
    email: Email,
    businessName: optional(stored(160, 'one', 'Enter your business name')),
    /** "I don't have a Firmivra account yet": then no account email. */
    noAccount: z.boolean(),
    accountEmail: optional(Email),
    productName: stored(120, 'one', 'Enter the product or platform name'),
    details: Message('Describe the product and the connection you need', 1000),
    websiteUrl: optional(WebsiteUrl),
    website: Honeypot,
  })
  .superRefine((v, ctx) => {
    if (`${v.firstName} ${v.lastName}`.length > 120) {
      ctx.addIssue({
        code: 'custom',
        path: ['lastName'],
        message: 'Your first and last name together can have at most 119 characters',
      });
    }
    if (!v.noAccount && !v.accountEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountEmail'],
        message: 'Enter the email of your Firmivra account',
      });
    }
    if (v.noAccount && v.accountEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountEmail'],
        message: 'Leave the account email empty when you have no account yet',
      });
    }
  });

export const PublicInquiry = z.discriminatedUnion('kind', [
  FaqQuestionInquiry,
  ContactInquiry,
  SupportInquiry,
  CallbackInquiry,
  IntegrationRequestInquiry,
]);
export type PublicInquiry = z.input<typeof PublicInquiry>;

/** The same answer whether the request was kept or dropped (a filled honeypot). */
export const PublicInquiryResponse = z.object({ ok: z.literal(true) });
export type PublicInquiryResponse = z.infer<typeof PublicInquiryResponse>;

// ---------- Super Admin ----------

export const WebsiteInquiryKind = z.enum([
  'FAQ_QUESTION',
  'CONTACT',
  'CALLBACK',
  'INTEGRATION_REQUEST',
]);
export type WebsiteInquiryKind = z.infer<typeof WebsiteInquiryKind>;
export const WebsiteInquiryStatus = z.enum(['NEW', 'HANDLED']);
export type WebsiteInquiryStatus = z.infer<typeof WebsiteInquiryStatus>;

export const WebsiteInquiryId = z.uuid();

export const WebsiteInquiriesQuery = z.strictObject({
  kind: WebsiteInquiryKind.optional(),
  status: WebsiteInquiryStatus.optional(),
});
export type WebsiteInquiriesQuery = z.input<typeof WebsiteInquiriesQuery>;

export const WebsiteInquiry = z.object({
  id: z.string(),
  kind: WebsiteInquiryKind,
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  firmName: z.string().nullable(),
  /** The contact topic ("Support: Billing" for a support request) or a callback's preferred time. */
  topic: z.string().nullable(),
  message: z.string().nullable(),
  productName: z.string().nullable(),
  websiteUrl: z.string().nullable(),
  accountEmail: z.string().nullable(),
  status: WebsiteInquiryStatus,
  handledAt: z.string().nullable(),
  createdAt: z.string(),
});
export type WebsiteInquiry = z.infer<typeof WebsiteInquiry>;

/** Newest first, at most `WEBSITE_INQUIRIES_PAGE`; `total` counts every match. */
export const WEBSITE_INQUIRIES_PAGE = 200;
export const WebsiteInquiryList = z.object({
  items: z.array(WebsiteInquiry),
  total: z.number().int(),
});
export type WebsiteInquiryList = z.infer<typeof WebsiteInquiryList>;

export const UpdateWebsiteInquiryRequest = z.strictObject({ status: WebsiteInquiryStatus });
export type UpdateWebsiteInquiryRequest = z.infer<typeof UpdateWebsiteInquiryRequest>;
