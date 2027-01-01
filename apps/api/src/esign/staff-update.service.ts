import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import {
  NOTIFY_SERVICE,
  type EsignStaffEvent,
  type NotifyService,
} from '../notify/notify.types.js';
import { ESIGN_DIRECTORY, type EsignDirectory } from './requests/esign-directory.js';
import type { EsignRequestRecord } from './requests/esign.repository.js';

const errorName = (error: unknown) => {
  const name = error instanceof Error ? error.name : typeof error;
  return /^[A-Za-z][\w.]{0,63}$/.test(name) ? name : 'Error';
};

/**
 * Firm Sign Review 3 (FS-N10): staff status notices. The member who started a request gets one
 * email for each of SENT, VIEWED and SIGNED, from the firm's own outbound email path. The caller
 * only invokes this after the request's own write has succeeded, so a retry cannot duplicate a
 * notice. Delivery failures are logged by request id and error class only, never quoted.
 */
@Injectable()
export class EsignStaffUpdateService {
  private readonly logger = new Logger(EsignStaffUpdateService.name);

  constructor(
    @Inject(ESIGN_DIRECTORY) private readonly directory: EsignDirectory,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
    @Inject(ENV) private readonly env: Pick<Env, 'APP_BASE_URL'>,
  ) {}

  async sent(businessId: string, request: EsignRequestRecord): Promise<void> {
    await this.email(businessId, request, 'SENT');
  }

  async viewed(businessId: string, request: EsignRequestRecord, signerName: string): Promise<void> {
    await this.email(businessId, request, 'VIEWED', signerName);
  }

  async signed(
    businessId: string,
    request: EsignRequestRecord,
    signerName: string,
    waitingOn: string[],
  ): Promise<void> {
    await this.email(businessId, request, 'SIGNED', signerName, waitingOn);
  }

  private async email(
    businessId: string,
    request: EsignRequestRecord,
    event: EsignStaffEvent,
    signerName?: string,
    waitingOn?: string[],
  ): Promise<void> {
    const sender = await this.directory.member(businessId, request.senderUserId);
    if (!sender?.active || !sender.email) return;
    const link = new URL(`/firm-sign/requests/${request.id}`, this.env.APP_BASE_URL).toString();
    const data = {
      name: sender.name,
      title: request.title,
      event,
      ...(signerName ? { signerName } : {}),
      ...(waitingOn && waitingOn.length > 0 ? { waitingOn } : {}),
      link,
    };
    try {
      await this.notify.send({
        template: 'esign.staff-update',
        to: sender.email,
        businessId,
        data,
      });
    } catch (error) {
      // The request is already saved: a mail failure must not undo the event or answer 500.
      this.logger.warn(
        `esign staff update ${event} for ${request.id} failed (${errorName(error)})`,
      );
    }
  }
}
