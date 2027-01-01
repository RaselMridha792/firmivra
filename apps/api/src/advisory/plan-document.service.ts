import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@firmivra/db';
import {
  type DownloadLink,
  PLAN_DOC_LIMITS,
  PLAN_DOC_PICTURE_TYPES,
  type PlanDoc,
  type PlanDocPictureFile,
  planDocIsEmpty,
  planDocPictures,
  type PlanDocView,
  type UploadPutTicket,
  missingSections,
  withPlanDocSummary,
} from '@firmivra/types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { type PoolSecrets, Sealer } from '../auth/sealed.js';
import type { TenantContext } from '../common/request-context.js';
import { readImageHeader } from '../esign/engine/images.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { sniffImage } from '../settings/brand-assets.service.js';
import { refusal, storageUnavailable } from '../storage/document-records.js';
import {
  DOCUMENT_STORAGE,
  type DocumentStorage,
  onlyPut,
  PUT_URL_SECONDS,
  statusOf,
} from '../storage/document-storage.js';
import { UPLOAD_TOKEN_SECONDS } from '../storage/upload-token.js';
import { memberNames, notFound } from '../workspaces/common.js';
import type {
  ConfirmDocPictureBody,
  DocPictureUploadBody,
  SaveDocumentBody,
  SaveDocumentSummaryBody,
} from './advisory-input.js';
import { type AdvisoryCtx, AdvisoryReadService } from './advisory-read.service.js';
import { advErrors, DISCLAIMER, LOCKED_PLAN } from './advisory.common.js';
import { type PlanDocPdfPicture, renderPlanDocPdf } from './plan-document-pdf.js';
import {
  assertPlanDocSize,
  planDocOf,
  planDocPictureKey,
  storedPlanDoc,
  toStore,
  summaryOf,
  withSummary,
} from './plan-document.js';
import { pdfLink, planFileName } from './plan-pdf.js';

// Business Advisory Review 3 BP-05: the plan's paged document. Reading it takes reach of the plan
// (Staff: their assigned clients' only, any other is 404); changing it takes "Create/Edit plans" on
// a plan whose content may change (B9: not finalized, sent, waiting for the client or archived). A
// save names the revision it started from, so two staff members never overwrite each other unseen.
// Pictures go up in the usual three steps under the plan's own folder in the firm's prefix (ticket,
// PUT, confirm: size, SHA-256 and real type checked) and are placed by id. Audit: ids and counts,
// never the text.

type Out<S extends z.ZodType> = z.output<S>;

const PictureClaim = z.object({
  pool: z.literal('STAFF'),
  businessId: z.uuid(),
  userId: z.uuid(),
  planId: z.uuid(),
  pictureId: z.uuid(),
  contentType: z.enum(PLAN_DOC_PICTURE_TYPES),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
type PictureClaim = z.infer<typeof PictureClaim>;

export class PlanDocPictureTokens extends Sealer<PictureClaim> {
  constructor(secrets: PoolSecrets) {
    super('fv-advisory-plan-picture-upload-v1', PictureClaim, secrets);
  }
}

const select = {
  id: true,
  name: true,
  planType: true,
  targetYear: true,
  status: true,
  archivedAt: true,
  document: true,
  advisoryClientId: true,
  advisoryClient: {
    select: { archivedAt: true, client: { select: { displayName: true } } },
  },
} satisfies Prisma.AdvisoryPlanSelect;
type Plan = Prisma.AdvisoryPlanGetPayload<{ select: typeof select }>;

const LOCKED_REASON: Record<string, string> = {
  FINALIZED: 'This plan is finalized. Modify Plan starts a new draft revision.',
  SENT: 'This plan was sent to the client. Modify Plan starts a new draft revision.',
  AWAITING_CLIENT_APPROVAL:
    "This plan is waiting for the client's approval. Modify Plan withdraws the request.",
  CHANGES_REQUESTED:
    'The client asked for changes to this plan. Modify Plan starts a new draft revision.',
};
const lockedReason = (p: Plan): string | null =>
  p.archivedAt
    ? 'This plan is archived. Restore it to change it.'
    : p.advisoryClient.archivedAt
      ? 'The advisory client is archived. Restore the client first.'
      : (LOCKED_REASON[p.status] ?? null);

const nameOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

@Injectable()
export class PlanDocumentService {
  private readonly logger = new Logger(PlanDocumentService.name);

  constructor(
    private readonly read: AdvisoryReadService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
    private readonly tokens: PlanDocPictureTokens,
    private readonly audit: AuditService,
  ) {}

  private run<T>(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    fn: (ctx: AdvisoryCtx) => Promise<T>,
  ): Promise<T> {
    return this.read.inFirm(businessId, async (tx) =>
      fn(await this.read.ctx(tx, businessId, tenant, userId)),
    );
  }

  private async load(ctx: AdvisoryCtx, id: string): Promise<Plan> {
    const p = await ctx.tx.advisoryPlan.findFirst({
      where: { businessId: ctx.businessId, id, advisoryClient: this.read.reach(ctx) },
      select,
    });
    if (!p) throw notFound();
    return p;
  }

  /** The plan locked for a change of its document. */
  private async changeable(ctx: AdvisoryCtx, id: string): Promise<Plan> {
    await this.load(ctx, id);
    if (!ctx.perms.editPlans) throw advErrors.forbidden();
    await ctx.tx.$queryRaw`
      SELECT 1 FROM advisory_plans WHERE business_id = ${ctx.businessId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    const p = await this.load(ctx, id);
    if (p.archivedAt) throw advErrors.planArchived();
    if (p.advisoryClient.archivedAt) throw advErrors.clientArchived();
    if (LOCKED_PLAN.includes(p.status)) throw advErrors.planLocked();
    return p;
  }

  private async viewOf(ctx: AdvisoryCtx, p: Plan): Promise<PlanDocView> {
    const s = storedPlanDoc(p.document);
    const names = await memberNames(ctx.tx, ctx.businessId, [s.savedByUserId]);
    const locked = lockedReason(p);
    const summary = summaryOf(p.planType, p.document);
    return {
      document: s.document,
      revision: s.revision,
      savedAt: s.savedAt,
      savedByName: s.savedByUserId ? (names.get(s.savedByUserId) ?? null) : null,
      canEdit: ctx.perms.editPlans && locked === null,
      lockedReason: locked,
      summary: summary && {
        title: summary.title,
        text: summary.text,
        unwritten: missingSections(p.planType, p.document as Record<string, unknown>)
          .filter((x) => x.key !== summary.key)
          .map((x) => x.title),
      },
      disclaimer: DISCLAIMER,
      plan: {
        name: p.name,
        clientName: p.advisoryClient.client.displayName,
        planType: p.planType,
        targetYear: p.targetYear,
      },
    };
  }

  async view(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<PlanDocView> {
    const out = await this.run(businessId, tenant, userId, async (ctx) => {
      const p = await this.load(ctx, id);
      return { view: await this.viewOf(ctx, p), advisoryClientId: p.advisoryClientId };
    });
    await this.audit.log(
      'advisory_plan.document_viewed',
      { type: 'advisory_plan', id },
      { advisoryClientId: out.advisoryClientId },
    );
    return out.view;
  }

  save(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SaveDocumentBody>,
  ): Promise<PlanDocView> {
    assertPlanDocSize(body.document);
    return this.run(businessId, tenant, userId, async (ctx) => {
      const p = await this.changeable(ctx, id);
      const before = storedPlanDoc(p.document);
      if (before.revision !== body.revision) throw advErrors.saveConflict();
      // A picture is placed only once it was uploaded for this plan and is one.
      const known = new Set(planDocPictures(before.document));
      const added = planDocPictures(body.document).filter((x) => !known.has(x));
      const found = await Promise.all(added.map((x) => this.file(businessId, id, x)));
      if (found.some((f) => !f))
        throw advErrors.invalid(
          'document.sections',
          'A picture was not uploaded for this plan. Add it again.',
        );
      await ctx.tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          document: toStore(p.document, {
            document: body.document,
            revision: before.revision + 1,
            savedAt: new Date().toISOString(),
            savedByUserId: userId,
          }) as unknown as Prisma.InputJsonObject,
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        ctx.tx,
        'advisory_plan.document_saved',
        { type: 'advisory_plan', id },
        {
          advisoryClientId: p.advisoryClientId,
          revision: before.revision + 1,
          sections: body.document.sections.length,
          blocks: body.document.sections.reduce((n, s) => n + s.blocks.length, 0),
        },
      );
      return this.viewOf(ctx, await this.load(ctx, id));
    });
  }

  /** BP-12: the executive summary's words; the pages and the other sections stay as they are. */
  saveSummary(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SaveDocumentSummaryBody>,
  ): Promise<PlanDocView> {
    return this.run(businessId, tenant, userId, async (ctx) => {
      const p = await this.changeable(ctx, id);
      const now = summaryOf(p.planType, p.document);
      if (!now)
        throw advErrors.invalid('text', 'Only a Comprehensive plan has an executive summary.');
      if (now.text !== body.before) throw advErrors.saveConflict();
      await ctx.tx.advisoryPlan.update({
        where: { businessId_id: { businessId, id } },
        data: {
          document: withSummary(p.planType, p.document, body.text) as Prisma.InputJsonObject,
          updatedByUserId: userId,
        },
      });
      await this.audit.logIn(
        ctx.tx,
        'advisory_plan.summary_saved',
        { type: 'advisory_plan', id },
        { advisoryClientId: p.advisoryClientId, written: body.text !== null },
      );
      return this.viewOf(ctx, await this.load(ctx, id));
    });
  }

  /** Step 1 of adding a picture: a PUT ticket for a key in the plan's own folder. */
  async ticket(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof DocPictureUploadBody>,
  ): Promise<UploadPutTicket> {
    await this.run(businessId, tenant, userId, (ctx) => this.changeable(ctx, id));
    const pictureId = randomUUID();
    const presigned = await this.s3('presign PUT', () =>
      this.storage.presignUpload({ key: planDocPictureKey(businessId, id, pictureId), ...body }),
    );
    // At most 5 MB: always one PUT.
    const put = onlyPut(presigned);
    return {
      uploadToken: await this.tokens.seal(
        { pool: 'STAFF', businessId, userId, planId: id, pictureId, ...body },
        UPLOAD_TOKEN_SECONDS,
      ),
      method: 'PUT',
      url: put.url,
      headers: put.headers,
      expiresAt: new Date(Date.now() + PUT_URL_SECONDS * 1000).toISOString(),
    };
  }

  /** Step 3: the stored file is checked and ready to place; 410 for another's or an old ticket. */
  async confirm(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof ConfirmDocPictureBody>,
  ): Promise<PlanDocPictureFile> {
    // The plan first: another firm's or another client's plan is 404 whatever the ticket.
    const plan = await this.run(businessId, tenant, userId, (ctx) => this.changeable(ctx, id));
    const claim = (await this.tokens.open(body.uploadToken, 'STAFF'))?.value;
    if (claim?.businessId !== businessId || claim.userId !== userId || claim.planId !== id)
      throw refusal('UPLOAD_EXPIRED');
    const key = planDocPictureKey(businessId, id, claim.pictureId);
    const head = await this.s3('HEAD', () => this.storage.head(key));
    const bytes = head ? await this.s3('GET', () => this.storage.read(key)) : null;
    let size: { width: number; height: number } | null = null;
    if (
      head?.contentEncoding === null &&
      bytes !== null &&
      bytes.byteLength === claim.sizeBytes &&
      bytes.byteLength <= PLAN_DOC_LIMITS.pictureMaxBytes &&
      createHash('sha256').update(bytes).digest('hex') === claim.sha256 &&
      sniffImage(bytes) === claim.contentType
    ) {
      try {
        size = readImageHeader(claim.contentType, bytes);
      } catch {
        size = null;
      }
    }
    if (!size || size.width < 1 || size.height < 1) {
      await this.storage.remove(key).catch((error: unknown) => {
        this.logger.warn(
          `Could not delete a plan picture: ${nameOf(error)} (HTTP ${statusOf(error)})`,
        );
      });
      throw advErrors.invalid('picture', 'Choose a PNG or JPEG picture.');
    }
    await this.audit.log(
      'advisory_plan.document_picture_uploaded',
      { type: 'advisory_plan', id },
      { advisoryClientId: plan.advisoryClientId, pictureId: claim.pictureId },
    );
    return { id: claim.pictureId, widthPx: size.width, heightPx: size.height };
  }

  /** A picture uploaded for this plan, to show it in the editor; 404 for any other. */
  async picture(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    pictureId: string,
  ): Promise<PlanDocPdfPicture> {
    await this.run(businessId, tenant, userId, (ctx) => this.load(ctx, id));
    const file = await this.file(businessId, id, pictureId);
    if (!file) throw notFound();
    return file;
  }

  /** The working copy as a PDF, behind a 5-minute link. Audited. */
  async pdf(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<DownloadLink> {
    const p = await this.run(businessId, tenant, userId, (ctx) => this.load(ctx, id));
    const document = withPlanDocSummary(planDocOf(p.document), summaryOf(p.planType, p.document));
    const bytes = await this.render(businessId, id, document, p.name, 'Working copy.');
    const link = await pdfLink(
      this.files,
      businessId,
      bytes,
      `${planFileName(p.name, 0).replace(/-v0$/, '')}-draft.pdf`,
    );
    await this.audit.log(
      'advisory_plan.downloaded',
      { type: 'advisory_plan', id },
      { advisoryClientId: p.advisoryClientId, version: null, format: 'PDF', by: 'STAFF' },
    );
    return link;
  }

  /**
   * A kept version's document as a PDF; null when nothing was written in it (the version's PDF is
   * then made from the builder's steps). The caller has checked who may read the version.
   */
  async versionPdf(
    businessId: string,
    planId: string,
    kept: { document?: unknown; planName?: string; planType?: string | null },
    status: { version: number; deliveredOn: string | null; approvedOn: string | null },
  ): Promise<Uint8Array | null> {
    const document = planDocOf(kept.document);
    if (planDocIsEmpty(document)) return null;
    const line = status.approvedOn
      ? `Approved by the client on ${status.approvedOn}.`
      : status.deliveredOn
        ? `Delivered on ${status.deliveredOn}; not approved by the client.`
        : 'Not delivered to the client yet.';
    return this.render(
      businessId,
      planId,
      withPlanDocSummary(document, summaryOf(kept.planType, kept.document)),
      kept.planName ?? 'Business plan',
      `Version ${status.version} \u2022 ${line}`,
    );
  }

  private async render(
    businessId: string,
    planId: string,
    document: PlanDoc,
    title: string,
    status: string,
  ): Promise<Uint8Array> {
    const pictures = new Map<string, PlanDocPdfPicture>();
    for (const id of planDocPictures(document)) {
      const file = await this.file(businessId, planId, id);
      if (file) pictures.set(id, file);
    }
    return renderPlanDocPdf({ title, document, pictures, status, disclaimer: DISCLAIMER });
  }

  /** A picture's file, its type read from its own bytes; null when the plan has none by that id. */
  private async file(
    businessId: string,
    planId: string,
    pictureId: string,
  ): Promise<PlanDocPdfPicture | null> {
    const key = planDocPictureKey(businessId, planId, pictureId);
    // HEAD first: S3 answers a GET of a key that does not exist with 403, not 404.
    if (!(await this.s3('HEAD', () => this.storage.head(key)))) return null;
    const bytes = await this.s3('GET', () => this.storage.read(key));
    if (!bytes || bytes.byteLength > PLAN_DOC_LIMITS.pictureMaxBytes) return null;
    const type = sniffImage(bytes);
    return type === 'image/png' || type === 'image/jpeg' ? { bytes, type } : null;
  }

  private async s3<T>(operation: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      this.logger.warn(`Storage ${operation} failed: ${nameOf(error)} (HTTP ${statusOf(error)})`);
      throw storageUnavailable();
    }
  }
}
