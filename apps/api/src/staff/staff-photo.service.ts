import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { Database, TxClient } from '@firmivra/db';
import {
  STAFF_PHOTO_FIELD,
  STAFF_PHOTO_LIMITS,
  STAFF_PHOTO_NOT_AN_IMAGE,
  type StaffPhoto,
  type UploadPutTicket,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { type PoolSecrets, Sealer } from '../auth/sealed.js';
import { DATABASE } from '../database/database.module.js';
import { photoTypeOfKey } from '../locations/locations-read.service.js';
import { sniffImage } from '../settings/brand-assets.service.js';
import { logoIdOf } from '../settings/logo-checks.js';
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
import type { ConfirmStaffPhotoBody, StaffPhotoUploadBody } from './staff-input.js';
import {
  assertActsOn,
  invalid,
  lockTarget,
  requireManager,
  type StaffActor,
} from './staff.common.js';

// Staff Review 3 R05, the profile photo: the same three steps and checks as the location photo
// (locations/location-photo.service.ts). The API picks the key under the firm's prefix
// (tenant/{businessId}/staff-photos/, the database's CHECK), the browser PUTs exactly that file,
// and confirm checks its size, SHA-256 and real type (JPG, PNG or WebP by its first bytes) before
// the member's row points at it. A refused file is deleted, and so is the photo it replaces.
// Everyone changes their own photo (My Profile); someone else's takes Staff Management edit and
// the account authority rule (Edit Staff). Both write memberships.photo_key. Audit: ids only.

type Out<S extends z.ZodType> = z.output<S>;

const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const PhotoClaim = z.object({
  pool: z.literal('STAFF'),
  businessId: z.uuid(),
  userId: z.uuid(),
  membershipId: z.uuid(),
  key: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
type PhotoClaim = z.infer<typeof PhotoClaim>;

export class StaffPhotoTokens extends Sealer<PhotoClaim> {
  constructor(secrets: PoolSecrets) {
    super('fv-staff-photo-upload-v1', PhotoClaim, secrets);
  }
}

/** Whose photo: the signed-in member's own, or the member an Owner or Admin edits. */
export type PhotoOf = { own: true } | { own: false; membershipId: string };

const nameOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

@Injectable()
export class StaffPhotoService {
  private readonly logger = new Logger(StaffPhotoService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly tokens: StaffPhotoTokens,
    private readonly audit: AuditService,
  ) {}

  /** Step 1: a PUT ticket for the member's photo. */
  async ticket(
    actor: StaffActor,
    of: PhotoOf,
    body: Out<typeof StaffPhotoUploadBody>,
  ): Promise<UploadPutTicket> {
    const { businessId } = actor;
    const membershipId = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
      this.target(tx, actor, of).then((m) => m.id),
    );
    const ext = EXTENSION[body.contentType];
    if (!ext || body.sizeBytes > STAFF_PHOTO_LIMITS.maxBytes)
      throw invalid('contentType', 'Upload a JPG, PNG or WebP image of at most 5 MB');
    const key = `tenant/${businessId}/staff-photos/${randomUUID()}.${ext}`;
    const claim: PhotoClaim = {
      pool: 'STAFF',
      businessId,
      userId: actor.userId,
      membershipId,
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

  /** Step 3: the stored file becomes the member's photo; 410 for someone else's or an old ticket. */
  async confirm(
    actor: StaffActor,
    of: PhotoOf,
    body: Out<typeof ConfirmStaffPhotoBody>,
  ): Promise<StaffPhoto> {
    const { businessId } = actor;
    // The member first: another firm's id is 404 whatever the ticket.
    const membershipId = await this.database.withScope({ kind: 'business', businessId }, (tx) =>
      this.target(tx, actor, of).then((m) => m.id),
    );
    const claim = (await this.tokens.open(body.uploadToken, 'STAFF'))?.value;
    if (
      claim?.businessId !== businessId ||
      claim.userId !== actor.userId ||
      claim.membershipId !== membershipId
    )
      throw refusal('UPLOAD_EXPIRED');
    const head = await this.s3('HEAD', () => this.storage.head(claim.key));
    const bytes = head ? await this.s3('GET', () => this.storage.read(claim.key)) : null;
    const stored =
      head &&
      head.contentEncoding === null &&
      bytes?.byteLength === claim.sizeBytes &&
      bytes.byteLength <= STAFF_PHOTO_LIMITS.maxBytes &&
      createHash('sha256').update(bytes).digest('hex') === claim.sha256;
    // The file that was sent, but not an image whatever its name says (a text file renamed
    // .png): said on the photo field, in the screen's own words.
    const notAnImage = stored && sniffImage(bytes) !== claim.contentType;
    if (!stored || notAnImage) {
      await this.discard(claim.key);
      throw notAnImage
        ? invalid(STAFF_PHOTO_FIELD, STAFF_PHOTO_NOT_AN_IMAGE)
        : invalid('uploadToken', "The photo doesn't match what was uploaded");
    }
    const old = await this.set(actor, of, claim.key);
    if (old && old !== claim.key) await this.discard(old);
    return { avatarUrl: await this.link(claim.key) };
  }

  /** Remove Photo: repeating is harmless. The initials show again. */
  async remove(actor: StaffActor, of: PhotoOf): Promise<StaffPhoto> {
    const old = await this.set(actor, of, null);
    if (old) await this.discard(old);
    return { avatarUrl: null };
  }

  /** A short-lived link to a stored photo (outside any transaction); null when there is none. */
  async link(key: string | null | undefined): Promise<string | null> {
    if (!key) return null;
    return this.storage
      .presignDownload({
        key,
        fileName: `staff-photo.${key.split('.').pop() ?? 'jpg'}`,
        contentType: photoTypeOfKey(key),
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not sign a staff photo link (${nameOf(error)}, HTTP ${statusOf(error)})`,
        );
        return null;
      });
  }

  /**
   * The member whose photo changes, locked. Their own: the signed-in member's row in this firm.
   * Someone else's: the actor is still an Owner or Admin and may edit that account (SM14).
   */
  private async target(tx: TxClient, actor: StaffActor, of: PhotoOf) {
    const { businessId } = actor;
    if (of.own) {
      const mine = await tx.membership.findFirst({
        where: { businessId, userId: actor.userId },
        select: { id: true },
      });
      if (!mine) throw notFound();
      await lockTarget(tx, businessId, mine.id);
      return { id: mine.id };
    }
    await requireManager(tx, actor);
    const target = await lockTarget(tx, businessId, of.membershipId);
    // Their own row by its id is their own photo, as on My Profile.
    if (target.userId !== actor.userId) await assertActsOn(tx, actor, target, 'edit');
    return { id: target.id };
  }

  /** Sets the photo and audits it in one transaction; returns the key it replaced. */
  private set(actor: StaffActor, of: PhotoOf, key: string | null): Promise<string | null> {
    const { businessId } = actor;
    return this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      const { id } = await this.target(tx, actor, of);
      const row = await tx.membership.findFirst({
        where: { businessId, id },
        select: { photoKey: true },
      });
      const old = row?.photoKey ?? null;
      if (old !== key) {
        // updatedAt stays: a photo is not one of the fields Edit Staff's save version guards.
        await tx.$executeRaw`UPDATE memberships SET photo_key = ${key} WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid`;
        await this.audit.logIn(
          tx,
          key ? 'staff.photo_set' : 'staff.photo_removed',
          { type: 'membership', id },
          { membershipId: id, photoId: logoIdOf(key ?? old!), own: of.own },
          { businessId },
        );
      }
      return old;
    });
  }

  /** A file nobody uses; should the delete fail it stays (private) and the log says so. */
  private async discard(key: string): Promise<void> {
    await this.storage.remove(key).catch((error: unknown) => {
      this.logger.warn(
        `Could not delete a staff photo: ${nameOf(error)} (HTTP ${statusOf(error)})`,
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
