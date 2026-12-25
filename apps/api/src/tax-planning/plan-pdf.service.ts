import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import {
  INVOICE_LOGO_READER,
  type InvoiceLogoReader,
  pdfLogoKeys,
  readPdfLogo,
} from '../payments/invoices/invoice-logo.js';
import { notFound } from '../workspaces/common.js';
import {
  planPdfContent,
  planPdfFileName,
  type PlanPdfSnapshot,
  renderPlanPdf,
} from './plan-pdf.js';
import { TaxPlanReadService } from './plan-read.service.js';
import { TaxPlansService } from './plans.service.js';
import { CONTENT_FROZEN, todayIn } from './tax-planning.common.js';

export interface PlanPdfFile {
  bytes: Uint8Array;
  fileName: string;
}

/**
 * Tax Planning Review 3 (R01): Preview PDF and Download PDF of a plan, in Review & Save and in its
 * versions. A kept version is drawn from its own snapshot, so a later revision never changes it.
 * The plan as it is now is its newest kept version while its content is frozen (Finalized and
 * after); while it is being worked on it is drawn as it stands and marked Draft, and a closed plan
 * is marked "Working copy (not the sent version)" with its final version named. The file is made
 * for the staff member who asked and goes nowhere else: nothing is sent to the client, stored or
 * shared. Each one is audited (the plan, the client and the version, never the content).
 */
@Injectable()
export class TaxPlanPdfService {
  private readonly logger = new Logger(TaxPlanPdfService.name);

  constructor(
    private readonly read: TaxPlanReadService,
    private readonly plans: TaxPlansService,
    private readonly audit: AuditService,
    @Inject(INVOICE_LOGO_READER) private readonly readLogo: InvoiceLogoReader,
  ) {}

  /** `version` null: the plan as it is now. */
  async pdf(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    version: number | null,
    mode: 'preview' | 'download',
  ): Promise<PlanPdfFile> {
    const found = await this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      const plan = await this.read.load(ctx, id);
      const newest = plan.taxPlanVersions[0]?.version;
      const wanted = version ?? (CONTENT_FROZEN.includes(plan.status) && newest ? newest : null);
      const kept =
        wanted === null
          ? null
          : await tx.taxPlanVersion.findFirst({
              where: { businessId, planId: id, version: wanted },
              select: { version: true, taxYear: true, snapshot: true, createdAt: true },
            });
      if (wanted !== null && !kept) throw notFound();
      // Review 3 (R01): a closed plan as it stands now is a working copy, not what the client was
      // sent; it names the final kept version (the newest one sent, or else the newest kept).
      const closed = kept === null && plan.status === 'CLOSED';
      const finalVersion = closed
        ? ((
            await tx.taxPlanVersion.findFirst({
              where: { businessId, planId: id, event: 'SENT' },
              orderBy: { version: 'desc' },
              select: { version: true },
            })
          )?.version ??
          newest ??
          null)
        : null;
      const [firm, settings, logoKeys] = await Promise.all([
        tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true } }),
        tx.businessSettings.findUnique({ where: { businessId }, select: { brandColor: true } }),
        pdfLogoKeys(tx, businessId),
      ]);
      const snapshot = kept
        ? (kept.snapshot as unknown as PlanPdfSnapshot)
        : (await this.plans.snapshotOf(ctx, plan)).snapshot;
      return {
        clientId: plan.clientId,
        brandColor: settings?.brandColor ?? null,
        logoKeys,
        content: planPdfContent(snapshot, {
          firmName: firm.name,
          clientName: plan.client.displayName,
          taxYear: kept?.taxYear ?? plan.planYear,
          version: kept?.version ?? null,
          date: todayIn(ctx.timezone, kept?.createdAt ?? new Date()),
          closed,
          finalVersion,
        }),
      };
    });
    const { content } = found;
    const bytes = await renderPlanPdf(content, {
      brandColor: found.brandColor,
      logo: await readPdfLogo(this.readLogo, businessId, found.logoKeys, this.logger),
    });
    await this.audit.log(
      mode === 'download' ? 'tax_plan.pdf_downloaded' : 'tax_plan.pdf_previewed',
      { type: 'tax_plan', id },
      { clientId: found.clientId, version: content.version, draft: content.draft },
    );
    return {
      bytes,
      fileName: planPdfFileName(
        content.planName,
        content.taxYear,
        content.version,
        content.workingCopy,
      ),
    };
  }
}
