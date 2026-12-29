import { z } from 'zod';
import { MemberRef } from '../clients/schemas.js';
import { clearable, text } from '../clients/text.js';
import { BookkeepingReportFigures } from './report-versions.js';
import { BookkeepingSyncStatus } from './schemas.js';

// Bookkeeping Review 3 (Flow-N1 Open Draft, Flow-N10 draft report controls; schema approved by
// Rasel, #1956/#1957): a report in progress opens as a Firmivra draft. The draft shows the source
// figures, the scope and the sync status; staff add balanced adjustments (each moves an amount
// from one of the client's categories to another, with a reason and optional evidence), attach
// supporting documents and recalculate. Nothing is written back: the ledger and the period's
// figures never change. A P&L made from the figures entered for a period (source MANUAL) has no
// categories to move between, so its figures change on the period instead.
// Routes (all under /business/bookkeeping/reports/{id}):
// - GET draft
// - POST adjustments; POST adjustments/{adjustmentId}/void
// - POST evidence; DELETE evidence/{evidenceId}
// Errors: 404 NOT_FOUND (not this firm's, or not in reach); 409 REPORT_STATE (not in progress),
// NOT_ADJUSTABLE (no figures, or a P&L from entered figures), NOT_THIS_CLIENTS (a category or
// document of another client), DUPLICATE (the document is already attached).

const Int = z.number().int();
const DateTime = z.iso.datetime({ offset: true });

export const BookkeepingAdjustmentId = z.uuid();
export const BookkeepingEvidenceId = z.uuid();

const NamedRef = z.object({ id: z.uuid(), name: z.string() });
const DocumentRef = z.object({ id: z.uuid(), fileName: z.string() });

export const BookkeepingReportAdjustment = z.object({
  id: z.uuid(),
  /** The category debited (an expense goes up, income goes down). */
  debitCategory: NamedRef,
  /** The category credited (income goes up, an expense goes down). */
  creditCategory: NamedRef,
  amountCents: Int.positive(),
  reason: z.string(),
  /** Evidence: one of the client's documents. */
  document: DocumentRef.nullable(),
  createdBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type BookkeepingReportAdjustment = z.infer<typeof BookkeepingReportAdjustment>;

export const BookkeepingReportEvidenceRow = z.object({
  id: z.uuid(),
  document: DocumentRef,
  note: z.string().nullable(),
  createdBy: MemberRef.nullable(),
  createdAt: DateTime,
});
export type BookkeepingReportEvidenceRow = z.infer<typeof BookkeepingReportEvidenceRow>;

/** GET .../reports/{id}/draft: worked out again on every read (Recalculate reads it again). */
export const BookkeepingReportDraft = z.object({
  reportId: z.uuid(),
  /** Adjustments and evidence change only while the report is in progress. */
  editable: z.boolean(),
  /** Whether adjustments apply: figures from the ledger (not a P&L from entered figures). */
  adjustable: z.boolean(),
  /** Why there are no figures (a Custom report not set up yet, no period, no P&L source). */
  reason: z.string().nullable(),
  period: z.object({ start: z.iso.date(), end: z.iso.date() }).nullable(),
  /** The source figures, as they are now. */
  original: BookkeepingReportFigures.nullable(),
  /** The source figures plus the live adjustments (equal to the original when there are none). */
  revised: BookkeepingReportFigures.nullable(),
  adjustments: z.array(BookkeepingReportAdjustment),
  evidence: z.array(BookkeepingReportEvidenceRow),
  /** The client's accounting software connection, when there is one. */
  sync: z
    .object({
      provider: z.string(),
      status: BookkeepingSyncStatus,
      lastSyncedAt: DateTime.nullable(),
    })
    .nullable(),
  /** Accounts a Balance Sheet or Cash Flow has no statement for (generating waits for them). */
  missingStatements: z.array(z.string()),
  preparerNote: z.string().nullable(),
  /** When these figures were worked out. */
  calculatedAt: DateTime,
});
export type BookkeepingReportDraft = z.infer<typeof BookkeepingReportDraft>;

const Cents = Int.min(1, 'Enter an amount above zero').max(100_000_000_000_000);

export const AddBookkeepingAdjustmentRequest = z
  .strictObject({
    debitCategoryId: z.uuid(),
    creditCategoryId: z.uuid(),
    amountCents: Cents,
    reason: text(1000, 'many', 'Say why the amount moves'),
    documentId: z.uuid().nullable().optional(),
  })
  .refine((b) => b.debitCategoryId !== b.creditCategoryId, {
    message: 'Choose two different categories',
    path: ['creditCategoryId'],
  });
export type AddBookkeepingAdjustmentRequest = z.input<typeof AddBookkeepingAdjustmentRequest>;

export const AddBookkeepingEvidenceRequest = z.strictObject({
  documentId: z.uuid(),
  note: clearable(text(1000, 'many')),
});
export type AddBookkeepingEvidenceRequest = z.input<typeof AddBookkeepingEvidenceRequest>;
