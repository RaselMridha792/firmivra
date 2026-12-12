import { BadRequestException, ConflictException, type HttpException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import type {
  TaxReturnBlocker,
  TaxReturnDetail,
  TaxReturnRow,
  TaxReturnWorkflowStatus,
} from '@firmivra/types';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { memberRef } from '../workspaces/common.js';

// Shared by the Tax Returns workspace (R55; contract packages/types/src/tax-returns/workspace.ts).

export const invalid = (message: string, path?: string) =>
  new BadRequestException({ code: 'VALIDATION_FAILED', message, ...(path ? { path } : {}) });
export const conflict = (code: string, message: string, details?: unknown) =>
  new ConflictException({ code, message, ...(details ? { details } : {}) });

/** The database's step of each workflow status (tax_return_step); Waiting on Client has none. */
export const STEP: Partial<Record<TaxReturnWorkflowStatus, number>> = {
  IN_PREPARATION: 1,
  IN_CORRECTION: 1,
  READY_FOR_REVIEW: 2,
  READY_FOR_SIGNATURE: 3,
  READY_TO_FILE: 4,
  TRANSMITTED: 5,
  REJECTED: 6,
  ACCEPTED: 7,
  CLOSED: 8,
};
const ALL: TaxReturnWorkflowStatus[] = [
  'IN_PREPARATION',
  'WAITING_ON_CLIENT',
  'READY_FOR_REVIEW',
  'READY_FOR_SIGNATURE',
  'READY_TO_FILE',
  'TRANSMITTED',
  'ACCEPTED',
  'REJECTED',
  'IN_CORRECTION',
  'CLOSED',
];

/** Where the database lets a return go from its workflow status (tax_returns_0_workflow). */
export function canMoveTo(from: TaxReturnWorkflowStatus): TaxReturnWorkflowStatus[] {
  if (from === 'TRANSMITTED') return ['ACCEPTED', 'REJECTED', 'CLOSED'];
  if (from === 'ACCEPTED') return ['CLOSED'];
  if (from === 'CLOSED') return [];
  // Review 2: a rejected return goes to In Correction before review (never straight to it), and
  // In Correction follows only a rejection.
  // Review 2 (TX-F22): from Rejected, only In Correction (the preparer's correction comes first).
  if (from === 'REJECTED') return ['IN_CORRECTION'];
  return ALL.filter((s) => s !== from && s !== 'IN_CORRECTION');
}

/**
 * Review 2 (TX-F21): resolving or downgrading an Error once the return is past Ready for Review
 * (Ready for Signature or Ready to File) sends it back to Ready for Review for the reviewer's
 * approval, with the reason in its history. A filed return stays as filed. True when it moved.
 */
export async function backToReview(
  tx: TxClient,
  r: { id: string; workflowStatus: TaxReturnWorkflowStatus },
  userId: string,
  reason: string,
): Promise<boolean> {
  if (r.workflowStatus !== 'READY_FOR_SIGNATURE' && r.workflowStatus !== 'READY_TO_FILE') {
    return false;
  }
  await tx.taxReturn.update({
    where: { id: r.id },
    data: {
      workflowStatus: 'READY_FOR_REVIEW',
      statusReason: `Re-review after an error changed: ${reason}`.slice(0, 500),
      updatedByUserId: userId,
    },
  });
  return true;
}

/**
 * Tax Returns Review Two CR-3 (R56, Nov 20; lead's decision): the changes that, after approval,
 * send a return back to review. Answered to her: "amounts, filing status, form type, states".
 */
export const MATERIAL_LABEL = {
  amounts: 'the refund or amount due',
  filingStatus: 'the filing status',
  formType: 'the form type',
  states: 'the states it is filed in',
} as const;
export type MaterialField = keyof typeof MATERIAL_LABEL;

/**
 * CR-3: a material change (MATERIAL_LABEL) to a return that passed review (Ready for Signature or
 * Ready to File) sends it back to Ready for Review. Each approved review step is asked again as a
 * new pending step (the decided ones stay as they were, as history), and the history row names
 * what changed. A filed return stays as filed. True when it moved.
 */
export async function backToReviewAfterChange(
  tx: TxClient,
  businessId: string,
  r: { id: string; workflowStatus: TaxReturnWorkflowStatus },
  userId: string,
  fields: MaterialField[],
): Promise<boolean> {
  if (fields.length === 0) return false;
  if (r.workflowStatus !== 'READY_FOR_SIGNATURE' && r.workflowStatus !== 'READY_TO_FILE') {
    return false;
  }
  const steps = await tx.taxReturnApproval.findMany({
    where: { businessId, taxReturnId: r.id },
    orderBy: { sortOrder: 'asc' },
    select: { step: true, assignedUserId: true, status: true, sortOrder: true },
  });
  const again = new Map<string, string | null>();
  for (const s of steps) if (s.status === 'APPROVED') again.set(s.step, s.assignedUserId);
  for (const s of steps) if (s.status === 'PENDING') again.delete(s.step);
  let order = steps.reduce((top, s) => Math.max(top, s.sortOrder), -1) + 1;
  for (const [step, assignedUserId] of again) {
    await tx.taxReturnApproval.create({
      data: { businessId, taxReturnId: r.id, step, assignedUserId, sortOrder: order++ },
    });
  }
  const what = fields.map((f) => MATERIAL_LABEL[f]).join(', ');
  await tx.taxReturn.update({
    where: { id: r.id },
    data: {
      workflowStatus: 'READY_FOR_REVIEW',
      statusReason: `Sent back to review: ${what} changed after approval`.slice(0, 500),
      updatedByUserId: userId,
    },
  });
  return true;
}

/** Validation results from least to most severe (a lower one is a downgrade). */
export const CHECK_RANK: Record<string, number> = { VALID: 0, INFO: 1, WARNING: 2, ERROR: 3 };

/** Going back a step (it needs a reason). */
export const isBackward = (from: TaxReturnWorkflowStatus, to: TaxReturnWorkflowStatus) =>
  STEP[from] !== undefined && STEP[to] !== undefined && STEP[to]! < STEP[from]!;

/**
 * Staff reach the returns of the clients assigned to them, and (F18, DECISIONS Nov 17) a return
 * they are the assigned preparer or reviewer of: that return only, never its client, because
 * Create and Assign offer every member as preparer. Owner and Admin reach every one.
 */
export function returnReach(tenant: TenantContext, userId: string): Prisma.TaxReturnWhereInput {
  const role = legacyFirmRole(tenant.role as Parameters<typeof legacyFirmRole>[0]);
  return role === 'STAFF'
    ? {
        OR: [
          { client: { assignedUserId: userId } },
          { preparerUserId: userId },
          { reviewerUserId: userId },
        ],
      }
    : {};
}

export const rowSelect = {
  id: true,
  taxYear: true,
  filingType: true,
  quarter: true,
  formType: true,
  workflowStatus: true,
  status: true,
  preparerUserId: true,
  reviewerUserId: true,
  dueOn: true,
  extendedDueOn: true,
  amendsReturnId: true,
  estimateAmountCents: true,
  estimateStatus: true,
  estimatePaidOn: true,
  archivedAt: true,
  updatedAt: true,
  client: {
    select: {
      id: true,
      displayName: true,
      accountType: true,
      email: true,
      phone: true,
      profile: { select: { ssnLast4: true, einLast4: true } },
    },
  },
  // Review 3 Missing 04 (waitingOn); the detail's blockers read the same.
  authorizations: {
    where: { required: true },
    select: { signedOn: true, esignRequest: { select: { status: true } } },
  },
  filings: { where: { required: true }, select: { status: true } },
  // TX-F20: the unresolved Error issues, which block Ready to File and filing.
  issues: { where: { severity: 'ERROR', resolvedAt: null }, select: { id: true } },
  documentRequests: { where: { status: 'REQUESTED' }, select: { id: true } },
} satisfies Prisma.TaxReturnSelect;
export type RowSource = Prisma.TaxReturnGetPayload<{ select: typeof rowSelect }>;

const SIGNED_BY = new Set(['TRANSMITTED', 'ACCEPTED', 'REJECTED', 'IN_CORRECTION', 'CLOSED']);

/** Review 3 Missing 04: what a return waits on now. */
export function waitingOnOf(r: RowSource): TaxReturnRow['waitingOn'] {
  const out: TaxReturnRow['waitingOn'] = [];
  const open = r.workflowStatus !== 'ACCEPTED' && r.workflowStatus !== 'CLOSED';
  if (open && r.documentRequests.length > 0) out.push('DOCUMENTS');
  if (
    !SIGNED_BY.has(r.workflowStatus) &&
    r.authorizations.some((a) => !a.signedOn && a.esignRequest?.status !== 'COMPLETED')
  ) {
    out.push('SIGNATURE');
  }
  if (open && r.issues.length > 0) out.push('ERRORS');
  if (r.filings.some((f) => f.status === 'TRANSMITTED')) out.push('AGENCY');
  return out;
}

export const detailSelect = {
  ...rowSelect,
  statusReason: true,
  filingStatus: true,
  amendReason: true,
  finalValidatedAt: true,
  finalValidatedByUserId: true,
  importSource: true,
  importedAt: true,
  filedOn: true,
  firstFiledAt: true,
  filedTaxYear: true,
  extensionFiledOn: true,
  extendedDueOn: true,
  createdAt: true,
  // A business return's own copy of the business (#1176); the sealed EIN is never read here.
  businessName: true,
  businessEinLast4: true,
  businessAddressLine1: true,
  businessAddressLine2: true,
  businessCity: true,
  businessState: true,
  businessPostalCode: true,
  engagement: { select: { id: true, title: true } },
  document: { select: { id: true, fileName: true } },
  amends: { select: { id: true, taxYear: true, formType: true, firstFiledAt: true } },
  amendedBy: { select: { id: true, workflowStatus: true }, orderBy: { createdAt: 'asc' } },
  checklist: {
    where: { section: 'VALIDATION' },
    select: { result: true, acknowledgedAt: true },
  },
  approvals: { select: { status: true } },
} satisfies Prisma.TaxReturnSelect;
export type DetailSource = Prisma.TaxReturnGetPayload<{ select: typeof detailSelect }>;

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const today = () => new Date().toISOString().slice(0, 10);

/** "***-**-1234" for a person, "**-***1234" for a business, from the last four only. */
function maskedId(c: RowSource['client']): string | null {
  if (c.profile?.ssnLast4) return `***-**-${c.profile.ssnLast4}`;
  if (c.profile?.einLast4) return `**-***${c.profile.einLast4}`;
  return null;
}

export function toRow(r: RowSource, names: Map<string, string>): TaxReturnRow {
  return {
    id: r.id,
    client: {
      id: r.client.id,
      name: r.client.displayName,
      accountType: r.client.accountType,
      maskedId: maskedId(r.client),
    },
    taxYear: r.taxYear,
    filingType: r.filingType,
    quarter: r.quarter,
    formType: r.formType,
    workflowStatus: r.workflowStatus,
    status: r.status,
    preparer: memberRef(names, r.preparerUserId),
    reviewer: memberRef(names, r.reviewerUserId),
    dueOn: day(r.dueOn),
    extendedDueOn: day(r.extendedDueOn),
    amendsReturnId: r.amendsReturnId,
    estimate:
      r.quarter === null
        ? null
        : {
            amountCents: r.estimateAmountCents,
            status: r.estimateStatus,
            paidOn: day(r.estimatePaidOn),
            overdue: r.estimateStatus !== 'PAID' && !!r.dueOn && day(r.dueOn)! < today(),
          },
    archivedAt: r.archivedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    waitingOn: waitingOnOf(r),
  };
}

/** Next Steps: what the database would refuse on the way to Ready to File, Transmitted, Accepted. */
export function blockersOf(r: DetailSource): TaxReturnBlocker[] {
  const out: TaxReturnBlocker[] = [];
  const step = STEP[r.workflowStatus] ?? 0;
  if (step < 4) {
    if (r.checklist.length > 0) {
      if (!r.finalValidatedAt) out.push('VALIDATION_NOT_RUN');
      if (r.checklist.some((c) => c.result === 'ERROR')) out.push('VALIDATION_ERRORS');
      if (r.checklist.some((c) => c.result === 'WARNING' && !c.acknowledgedAt)) {
        out.push('WARNINGS_NOT_ACKNOWLEDGED');
      }
    }
    if (r.approvals.some((a) => a.status === 'PENDING')) out.push('APPROVAL_PENDING');
    if (r.approvals.some((a) => a.status === 'RETURNED')) out.push('APPROVAL_RETURNED');
    if (r.authorizations.some((a) => !a.signedOn && a.esignRequest?.status !== 'COMPLETED')) {
      out.push('AUTHORIZATION_UNSIGNED');
    }
  }
  if (r.filings.length > 0) {
    const done = (s: string) => s === 'ACCEPTED' || s === 'PAPER_FILED';
    if (step === 4 && !r.filings.some((f) => f.status === 'TRANSMITTED' || done(f.status))) {
      out.push('NO_FILING_TRANSMITTED');
    }
    if ((step === 5 || step === 6) && !r.filings.every((f) => done(f.status))) {
      out.push('FILINGS_NOT_ACCEPTED');
    }
  }
  // Review 2 (TX-F20): from Ready to File on, a validation line back at Error blocks the next
  // filing record (a transmission, a retransmission or a paper filing) until it reads otherwise.
  if (
    step >= 4 &&
    r.checklist.some((c) => c.result === 'ERROR') &&
    r.filings.some((f) => f.status !== 'ACCEPTED' && f.status !== 'PAPER_FILED')
  ) {
    out.push('VALIDATION_ERRORS');
  }
  if (r.amends && !r.amends.firstFiledAt) out.push('ORIGINAL_NOT_FILED');
  // TX-F20: before it is filed, after a rejection (a retransmission is a filing too) and
  // (Review 3 F20/F25) while any required filing is still to be recorded, as the API refuses it.
  if (
    r.issues.length > 0 &&
    (step < 5 ||
      r.workflowStatus === 'REJECTED' ||
      r.filings.some((f) => f.status !== 'ACCEPTED' && f.status !== 'PAPER_FILED'))
  ) {
    out.push('VALIDATION_ISSUES_OPEN');
  }
  return out;
}

/**
 * Review 2 (rounding, her "Round up figures", never down): any cents go up to the next whole
 * dollar; a whole-dollar amount stays as it is (amounts are never negative). Used for a filing's
 * amounts and (Review 3 F29) a quarterly estimate when the firm rounds.
 */
export const toDollar = (cents: number) => Math.ceil(cents / 100) * 100;

/** Review 3 F16: a return counts as filed from its first filing recorded for any jurisdiction. */
export const isFiled = (r: { firstFiledAt: Date | null; filings: { status: string }[] }) =>
  r.firstFiledAt !== null || r.filings.some((f) => f.status !== 'NOT_FILED');

export function toDetail(
  r: DetailSource,
  names: Map<string, string>,
): Omit<TaxReturnDetail, 'canFinalize' | 'amountRounding'> {
  const row = toRow(r, names);
  return {
    ...row,
    client: { ...row.client, email: r.client.email, phone: r.client.phone },
    engagement: r.engagement,
    statusReason: r.statusReason,
    filingStatus: r.filingStatus,
    amends: r.amends
      ? { id: r.amends.id, taxYear: r.amends.taxYear, formType: r.amends.formType }
      : null,
    amendReason: r.amendReason,
    amendedBy: r.amendedBy,
    finalValidatedAt: r.finalValidatedAt?.toISOString() ?? null,
    finalValidatedBy: memberRef(names, r.finalValidatedByUserId),
    importSource: r.importSource,
    importedAt: r.importedAt?.toISOString() ?? null,
    filedOn: day(r.filedOn),
    firstFiledAt: r.firstFiledAt?.toISOString() ?? null,
    filedTaxYear: r.filedTaxYear,
    extensionFiledOn: day(r.extensionFiledOn),
    extendedDueOn: day(r.extendedDueOn),
    document: r.document,
    canMoveTo: canMoveTo(r.workflowStatus),
    blockers: blockersOf(r),
    businessIdentity:
      r.filingType === 'BUSINESS'
        ? {
            name: r.businessName,
            einLast4: r.businessEinLast4,
            addressLine1: r.businessAddressLine1,
            addressLine2: r.businessAddressLine2,
            city: r.businessCity,
            state: r.businessState,
            postalCode: r.businessPostalCode,
            // Review 3 F32: the as-filed identity locks at the first filing recorded for any
            // jurisdiction (transmitted, accepted, rejected or paper filed), whatever the
            // return's own workflow status.
            correctable:
              r.firstFiledAt === null && !r.filings.some((f) => f.status !== 'NOT_FILED'),
          }
        : null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The SQLSTATE and message behind a Prisma error from the pg adapter. */
function causeOf(error: unknown): { code?: string; message: string } {
  const meta = (error as { meta?: { driverAdapterError?: { cause?: unknown } } } | null)?.meta;
  const cause = meta?.driverAdapterError?.cause as
    { originalCode?: unknown; originalMessage?: unknown } | undefined;
  return {
    code: typeof cause?.originalCode === 'string' ? cause.originalCode : undefined,
    message: typeof cause?.originalMessage === 'string' ? cause.originalMessage : '',
  };
}

/**
 * The database's refusal of a workspace write (R37's tax return triggers raise 23514) as the
 * contract's answer, never a 500: a move it refuses is 409 STATUS_BLOCKED, a step back without a
 * reason 400 REASON_REQUIRED, an unfiled original 409 ORIGINAL_NOT_FILED, anything that is fixed
 * once filed, transmitted or decided 409 RETURN_LOCKED, another client's file 409 INVALID_DOCUMENT.
 */
export function workspaceRefusal(error: unknown): HttpException | undefined {
  const { code, message } = causeOf(error);
  if (code !== '23514') return undefined;
  // Review 2: an extension's new deadline stays after the due date (also when the due date moves).
  if (message.includes('tax_returns_extension')) {
    return invalid('The extended deadline must be after the due date', 'dueOn');
  }
  if (message.includes('moving back a step needs a reason')) {
    return new BadRequestException({
      code: 'REASON_REQUIRED',
      message: 'Say why it goes back a step',
    });
  }
  if (message.includes('amends a return that was filed')) {
    return conflict('ORIGINAL_NOT_FILED', 'An amended return amends a return that was filed');
  }
  if (message.includes('a new attempt follows a rejection')) {
    return conflict('ATTEMPT_PENDING', 'Record the answer to the last transmission first');
  }
  if (message.includes('stay linked')) {
    return conflict('DOCUMENT_LOCKED', 'The filed return and acknowledgment stay linked');
  }
  if (
    message.includes("is a document of the return's client") ||
    message.includes("the return's client's")
  ) {
    return conflict('INVALID_DOCUMENT', "The file or request is not this client's");
  }
  if (
    message.startsWith('tax returns: finish') ||
    message.startsWith('tax returns: every') ||
    message.startsWith('tax returns: record a transmission') ||
    message.startsWith('tax returns: a return that was filed cannot go')
  ) {
    return conflict('STATUS_BLOCKED', message.replace(/^tax returns: /, ''));
  }
  if (message.startsWith('tax return')) {
    return conflict('RETURN_LOCKED', message.replace(/^tax return[a-z ]*: /, ''));
  }
  // Any other rule of the table (a CHECK constraint): refused, never a 500.
  return conflict('RETURN_LOCKED', 'The return cannot change this way');
}
