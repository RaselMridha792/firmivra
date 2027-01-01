import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { MESSAGE_SETTINGS_DEFAULTS } from '@firmivra/types';
import type { Database } from '@firmivra/db';
import { deriveKey, poolSecrets } from '../../auth/sealed.js';
import { PortalInfoService } from '../../client-auth/portal-info.controller.js';
import { BUSINESS_MODULES, type BusinessModules } from '../../common/modules/requires-module.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { ESIGN_DIRECTORY, type EsignDirectory } from '../requests/esign-directory.js';
import { InjectDatabase } from '../requests/esign-prisma.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIG = /^[A-Za-z0-9_-]{22}$/;
/** The emails that carry a pixel: the invitation and the reminder. */
const TRACKED = ['esign.request', 'esign.reminder'];

/**
 * FS-014 email opens (owner's Dec 27 answer on #71). An invitation or a reminder carries a hidden
 * 1x1 image at `/api/v1/portal/{slug}/sign/opened/{emailId}?s=<sig>`: the signature is an HMAC of
 * the email's id under a key derived from the server's client-pool secret, so no one can record an
 * open for an email they were not sent. Its first load records EMAIL_OPENED for that recipient,
 * never VIEWED (that is the document). Only while the firm's Read receipts setting (Messages) is
 * On: Off, no pixel goes out and no open is recorded. Some email apps block images, so a missing
 * open never means the email was not read.
 */
@Injectable()
export class EsignOpenPixels {
  private readonly logger = new Logger(EsignOpenPixels.name);

  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(PortalInfoService) private readonly firms: Pick<PortalInfoService, 'activeFirm'>,
    @Inject(BUSINESS_MODULES) private readonly modules: BusinessModules,
    @Inject(ESIGN_DIRECTORY) private readonly directory: Pick<EsignDirectory, 'firm'>,
  ) {}

  private sign(emailId: string): string {
    const secret = poolSecrets(this.env).CLIENT;
    if (!secret) throw new Error('No client-pool secret for email open pixels');
    const key = deriveKey(secret, 'CLIENT', 'fv-esign-open-v1');
    return createHmac('sha256', key).update(emailId.toLowerCase()).digest('base64url').slice(0, 22);
  }

  /** The firm's Read receipts setting, as Messages answers it. */
  async enabled(businessId: string): Promise<boolean> {
    const row = await this.database
      .forBusiness(businessId)
      .messageSettings.findUnique({ where: { businessId }, select: { readReceiptsEnabled: true } });
    return row?.readReceiptsEnabled ?? MESSAGE_SETTINGS_DEFAULTS.readReceiptsEnabled;
  }

  /**
   * The pixel for the firm's email `emailId`, on the portal's host (PORTAL_BASE_URL), or undefined while Read receipts is Off (or the setting can't be read: no pixel is the safe side).
   */
  async forEmail(businessId: string, emailId: string): Promise<string | undefined> {
    try {
      if (!(await this.enabled(businessId))) return undefined;
      const { slug } = await this.directory.firm(businessId);
      const origin = new URL(this.env.PORTAL_BASE_URL).origin;
      return `${origin}/api/v1/portal/${slug}/sign/opened/${emailId}?s=${this.sign(emailId)}`;
    } catch (error) {
      this.logger.warn(`esign email ${emailId}: no open pixel (${(error as Error).name})`);
      return undefined;
    }
  }

  /**
   * A pixel was loaded. Records EMAIL_OPENED once per email, for its recipient, when the signature
   * matches and Read receipts is On. Answers nothing either way: the image is the same.
   */
  async opened(slug: string, emailId: string, sig: string | undefined): Promise<void> {
    if (!UUID.test(emailId) || !sig || !SIG.test(sig)) return;
    const expected = Buffer.from(this.sign(emailId));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return;
    const firm = await this.firms.activeFirm(slug).catch(() => null);
    if (!firm || !(await this.modules.isEnabled(firm.id, 'esign'))) return;
    if (!(await this.enabled(firm.id))) return;
    const db = this.database.forBusiness(firm.id);
    const email = await db.esignEmail.findUnique({
      where: { id: emailId },
      select: { requestId: true, recipientId: true, template: true, createdAt: true },
    });
    if (!email?.recipientId || !TRACKED.includes(email.template)) return;
    const recipient = await db.esignRecipient.findUnique({
      where: { id: email.recipientId },
      select: { id: true, name: true },
    });
    if (!recipient) return;
    // One open per email: a mail app reloading the image adds nothing.
    const seen = await db.esignEvent.findFirst({
      where: {
        requestId: email.requestId,
        recipientId: recipient.id,
        type: 'EMAIL_OPENED',
        createdAt: { gte: email.createdAt },
      },
      select: { id: true },
    });
    if (seen) return;
    await db.esignEvent.create({
      data: {
        id: randomUUID(),
        businessId: firm.id,
        requestId: email.requestId,
        type: 'EMAIL_OPENED',
        actorKind: 'SIGNER',
        actorName: recipient.name,
        recipientId: recipient.id,
        recipientName: recipient.name,
      },
    });
  }
}
