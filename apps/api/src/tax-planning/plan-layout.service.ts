import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { TxClient } from '@firmivra/db';
import {
  DEFAULT_PLAN_LAYOUT,
  PLAN_LAYOUT_LIMITS,
  type PlanLayout,
  type PlanLayoutView,
  type PlanPictureFile,
  PlanLayoutPictureType,
  type UploadPutTicket,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { type PoolSecrets, Sealer } from '../auth/sealed.js';
import type { TenantContext } from '../common/request-context.js';
import { readImageHeader } from '../esign/engine/images.js';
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
import { notFound } from '../workspaces/common.js';
import {
  assertLayoutSize,
  layoutOf,
  pictureFolder,
  pictureKey,
  picturesInLayouts,
  storedLayout,
} from './plan-layout.js';
import { type PlanShape, type TaxCtx, TaxPlanReadService } from './plan-read.service.js';
import { TaxPlansService } from './plans.service.js';
import {
  ARCHIVED_REASON,
  CLOSED_REASON,
  frozenReason,
  shownVersion,
  tpErrors,
} from './tax-planning.common.js';
import type {
  ConfirmPictureBody,
  PictureUploadBody,
  SaveLayoutBody,
} from './tax-planning-input.js';

// Tax Planning Review 3 (R02): the document's layout in Document View, saved with the plan for
// every staff member (tax_plan_layouts). Reading it takes access to the plan (Staff: their
// assigned clients' only, any other is 404); changing it takes Create/Edit plans, on a plan whose
// content may change (not archived, closed, or finalized until it is revised), and only the working
// copy changes: a kept version's layout was frozen with it. The document's title and note are the
// plan's own name and note for the client, changed in the plan by the same save. A save names the
// save it started from (etag), so two staff members never overwrite each other unseen. Pictures go up in the usual three steps under the plan's own
// folder in the firm's prefix (ticket, PUT, confirm: size, SHA-256 and real type checked) and are
// placed by id; a picture no layout holds any longer is deleted. Audit: ids, counts and names of
// the changed texts, never the text.

type Out<S extends z.ZodType> = z.output<S>;

const PictureClaim = z.object({
  pool: z.literal('STAFF'),
  businessId: z.uuid(),
  userId: z.uuid(),
  planId: z.uuid(),
  pictureId: z.uuid(),
  key: z.string(),
  contentType: PlanLayoutPictureType,
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
type PictureClaim = z.infer<typeof PictureClaim>;

export class PlanPictureTokens extends Sealer<PictureClaim> {
  constructor(secrets: PoolSecrets) {
    super('fv-tax-plan-picture-upload-v1', PictureClaim, secrets);
  }
}

const nameOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

@Injectable()
export class TaxPlanLayoutService {
  private readonly logger = new Logger(TaxPlanLayoutService.name);

  constructor(
    private readonly read: TaxPlanReadService,
    private readonly plans: TaxPlansService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly tokens: PlanPictureTokens,
    private readonly audit: AuditService,
  ) {}

  /** The working copy (`version` null) or the layout frozen with a kept version. */
  view(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    version: number | null,
  ): Promise<PlanLayoutView> {
    return this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      const plan = await this.read.load(ctx, id);
      if (version !== null) {
        const kept = await tx.taxPlanVersion.findFirst({
          where: { businessId, planId: id, version },
          select: { version: true },
        });
        if (!kept) throw notFound();
      }
      return this.viewOf(ctx, plan, version);
    });
  }

  /** Saves the working copy for every staff member. */
  async save(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof SaveLayoutBody>,
  ): Promise<PlanLayoutView> {
    const { layout } = body;
    assertLayoutSize(layout);
    const saved = await this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      const plan = await this.changeable(ctx, id);
      const current = await tx.taxPlanLayout.findFirst({
        where: { businessId, planId: id, version: null },
        select: { id: true, content: true, updatedAt: true },
      });
      if ((current?.updatedAt.toISOString() ?? null) !== body.etag) throw tpErrors.saveConflict();
      if (body.plan) await this.plans.changeTitleAndNote(ctx, plan, body.plan);
      const before = current ? layoutOf(current.content) : DEFAULT_PLAN_LAYOUT;
      // A picture is placed only once it was uploaded for this plan, as this type.
      const known = new Set(before.pictures.map((p) => p.id));
      const added = layout.pictures.filter((p) => !known.has(p.id));
      for (const p of added) {
        const stored = await this.s3('HEAD', () =>
          this.storage.head(pictureKey(businessId, id, p.id, p.type)),
        );
        if (!stored)
          throw tpErrors.invalid(
            'layout.pictures',
            'A picture was not uploaded for this plan. Add it again.',
          );
      }
      if (current)
        await tx.taxPlanLayout.update({
          where: { id: current.id },
          data: { content: storedLayout(layout), updatedByUserId: userId },
        });
      else
        await tx.taxPlanLayout.create({
          data: { businessId, planId: id, content: storedLayout(layout), updatedByUserId: userId },
        });
      await this.audit.logIn(
        tx,
        'tax_plan.layout_saved',
        { type: 'tax_plan', id },
        {
          clientId: plan.clientId,
          logo: layout.logo,
          margins: layout.margins,
          changedTexts: Object.keys(layout.texts).sort(),
          boxes: layout.boxes.length,
          pictures: layout.pictures.length,
          picturesAdded: added.map((p) => p.id),
        },
      );
      // The document is the plan's content: the plan changed, and work on it has begun.
      await this.plans.touch(ctx, id);
      // A picture taken out of the working copy that no kept version holds is no longer used.
      const kept = await picturesInLayouts(tx, businessId, id);
      const unused = before.pictures.filter((p) => !kept.has(p.id));
      return {
        view: await this.viewOf(ctx, await this.read.load(ctx, id), null),
        unused: unused.map((p) => pictureKey(businessId, id, p.id, p.type)),
      };
    });
    for (const key of saved.unused) await this.discard(key);
    return saved.view;
  }

  /** Step 1 of adding a picture: a PUT ticket for a key in the plan's own folder. */
  async ticket(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof PictureUploadBody>,
  ): Promise<UploadPutTicket> {
    await this.read.inFirm(businessId, async (tx) =>
      this.changeable(await this.read.ctx(tx, businessId, tenant, userId), id),
    );
    const pictureId = randomUUID();
    const key = pictureKey(businessId, id, pictureId, body.contentType);
    const claim: PictureClaim = {
      pool: 'STAFF',
      businessId,
      userId,
      planId: id,
      pictureId,
      key,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
    };
    const presigned = await this.s3('presign PUT', () =>
      this.storage.presignUpload({
        key,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        sha256: body.sha256,
      }),
    );
    // At most 5 MB: always one PUT.
    const put = onlyPut(presigned);
    return {
      uploadToken: await this.tokens.seal(claim, UPLOAD_TOKEN_SECONDS),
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
    body: Out<typeof ConfirmPictureBody>,
  ): Promise<PlanPictureFile> {
    // The plan first: another firm's or another client's plan is 404 whatever the ticket.
    const plan = await this.read.inFirm(businessId, async (tx) =>
      this.changeable(await this.read.ctx(tx, businessId, tenant, userId), id),
    );
    const claim = (await this.tokens.open(body.uploadToken, 'STAFF'))?.value;
    if (
      claim?.businessId !== businessId ||
      claim.userId !== userId ||
      claim.planId !== id ||
      !claim.key.startsWith(pictureFolder(businessId, id))
    )
      throw refusal('UPLOAD_EXPIRED');
    const head = await this.s3('HEAD', () => this.storage.head(claim.key));
    const bytes = head ? await this.s3('GET', () => this.storage.read(claim.key)) : null;
    const stored =
      head !== null &&
      head.contentEncoding === null &&
      bytes !== null &&
      bytes.byteLength === claim.sizeBytes &&
      bytes.byteLength <= PLAN_LAYOUT_LIMITS.pictureMaxBytes &&
      createHash('sha256').update(bytes).digest('hex') === claim.sha256;
    if (!stored) {
      await this.discard(claim.key);
      throw tpErrors.invalid('uploadToken', "The picture doesn't match what was uploaded");
    }
    // The file that was sent, but not a PNG or JPEG whatever its name says.
    let size: { width: number; height: number } | null = null;
    if (sniffImage(bytes) === claim.contentType) {
      try {
        size = readImageHeader(claim.contentType, bytes);
      } catch {
        size = null;
      }
    }
    if (!size || size.width < 1 || size.height < 1) {
      await this.discard(claim.key);
      throw tpErrors.invalid('picture', 'Choose a PNG or JPEG picture.');
    }
    await this.audit.log(
      'tax_plan.layout_picture_uploaded',
      { type: 'tax_plan', id },
      { clientId: plan.clientId, pictureId: claim.pictureId, contentType: claim.contentType },
    );
    return {
      id: claim.pictureId,
      type: claim.contentType,
      widthPx: size.width,
      heightPx: size.height,
    };
  }

  /** A picture one of the plan's saved layouts holds, to show it; 404 for any other. */
  async picture(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    pictureId: string,
  ): Promise<{ bytes: Uint8Array; type: PlanLayoutPictureType }> {
    const found = await this.read.inFirm(businessId, async (tx) => {
      await this.read.load(await this.read.ctx(tx, businessId, tenant, userId), id);
      return (await picturesInLayouts(tx, businessId, id)).get(pictureId);
    });
    if (!found) throw notFound();
    const bytes = await this.s3('GET', () =>
      this.storage.read(pictureKey(businessId, id, pictureId, found.type)),
    );
    if (!bytes || sniffImage(bytes) !== found.type) throw notFound();
    return { bytes, type: found.type };
  }

  /**
   * The pictures of a layout, read for a Word file or a PDF. A file that can't be read is left
   * out (the rest of the document is still made), and the log says so.
   */
  async pictureFiles(
    businessId: string,
    planId: string,
    layout: PlanLayout,
  ): Promise<Map<string, { bytes: Uint8Array; type: PlanLayoutPictureType }>> {
    const files = new Map<string, { bytes: Uint8Array; type: PlanLayoutPictureType }>();
    for (const p of layout.pictures) {
      const bytes = await this.storage
        .read(pictureKey(businessId, planId, p.id, p.type))
        .catch((error: unknown) => {
          this.logger.warn(
            `Could not read a plan picture: ${nameOf(error)} (HTTP ${statusOf(error)})`,
          );
          return null;
        });
      if (bytes && sniffImage(bytes) === p.type) files.set(p.id, { bytes, type: p.type });
    }
    return files;
  }

  /** Changing the layout: allowed to edit plans, on a plan whose content may change, locked. */
  private async changeable(ctx: TaxCtx, id: string) {
    if (!ctx.perms.edit) throw tpErrors.forbidden();
    await this.read.load(ctx, id);
    await ctx.tx.$queryRaw`
      SELECT 1 FROM tax_plans WHERE business_id = ${ctx.businessId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    const plan = await this.read.load(ctx, id);
    if (plan.archivedAt) throw tpErrors.planArchived();
    if (plan.status === 'CLOSED') throw tpErrors.invalidStatus(CLOSED_REASON);
    const frozen = frozenReason(plan.status);
    if (frozen) throw tpErrors.invalidStatus(frozen);
    return plan;
  }

  private async viewOf(
    ctx: TaxCtx,
    plan: PlanShape,
    version: number | null,
  ): Promise<PlanLayoutView> {
    // While the content is frozen the plan is shown as its newest kept version, layout and all.
    const row = await this.row(ctx.tx, ctx.businessId, plan.id, version ?? shownVersion(plan));
    const lockedReason =
      version !== null
        ? null
        : plan.archivedAt
          ? ARCHIVED_REASON
          : plan.status === 'CLOSED'
            ? CLOSED_REASON
            : frozenReason(plan.status);
    return {
      layout: row ? layoutOf(row.content) : DEFAULT_PLAN_LAYOUT,
      version,
      saved: row !== null,
      etag: version === null && row ? row.updatedAt.toISOString() : null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
      updatedByName: row?.updatedBy?.user.name ?? null,
      canEdit: version === null && ctx.perms.edit && lockedReason === null,
      lockedReason,
      plan:
        version === null
          ? { name: plan.name, clientNotes: plan.clientNotes, etag: plan.updatedAt.toISOString() }
          : null,
    };
  }

  private row(tx: TxClient, businessId: string, planId: string, version: number | null) {
    return tx.taxPlanLayout.findFirst({
      where: { businessId, planId, version },
      select: {
        content: true,
        updatedAt: true,
        updatedBy: { select: { user: { select: { name: true } } } },
      },
    });
  }

  /** A file nobody uses; should the delete fail it stays (private) and the log says so. */
  private async discard(key: string): Promise<void> {
    await this.storage.remove(key).catch((error: unknown) => {
      this.logger.warn(
        `Could not delete a plan picture: ${nameOf(error)} (HTTP ${statusOf(error)})`,
      );
    });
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
