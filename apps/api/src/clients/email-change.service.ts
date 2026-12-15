import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import { AuditService } from '../audit/audit.service.js';
import { IDENTITY_PROVIDER, type IdentityProvider } from '../auth/identity/identity-provider.js';
import { VerificationCodesService } from '../client-auth/verification-codes.service.js';
import { DATABASE } from '../database/database.module.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const taken = () =>
  new ConflictException({
    code: 'EMAIL_TAKEN',
    message: 'Another login already uses this email. Choose a different email.',
  });
const codeInvalid = () =>
  new BadRequestException({
    code: 'CODE_INVALID',
    message: 'That code is not right or has expired',
  });

/** "n***@example.com": the first letter and the domain only (R15, the old address's notice). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * Client Portal Review 3 R15: the client changes their sign-in email, verified (the lead's
 * option A, no schema change). The code is a `verification_codes` row (channel EMAIL, target the
 * new lower-case email), bound to this login, with the same expiry, attempts and hash as a
 * sign-up's. The change is all or nothing: the login's Cognito user, `users.email` and
 * `client_accounts.email` change in one step, and a Cognito failure changes nothing. The old
 * address is told, with the new one masked.
 */
@Injectable()
export class EmailChangeService {
  private readonly logger = new Logger(EmailChangeService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly codes: VerificationCodesService,
    @Inject(IDENTITY_PROVIDER) private readonly identity: IdentityProvider,
    @Inject(NOTIFY_SERVICE) private readonly notify: NotifyService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  /** The session's ACTIVE login, with what the change needs. */
  private async login(tx: TxClient, businessId: string, clientAccountId: string) {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId, status: 'ACTIVE' },
      select: {
        id: true,
        email: true,
        clientId: true,
        user: { select: { id: true, cognitoSub: true } },
      },
    });
    if (!account) throw notFound();
    return account;
  }

  /** Another login at this firm already has the email. */
  private async isTaken(tx: TxClient, businessId: string, accountId: string, email: string) {
    const other = await tx.clientAccount.findFirst({
      where: { businessId, email, id: { not: accountId } },
      select: { id: true },
    });
    return other !== null;
  }

  /** Step 1: a code to the new address, after the checks. */
  async request(businessId: string, clientAccountId: string, email: string): Promise<{ ok: true }> {
    const account = await this.inFirm(businessId, async (tx) => {
      const found = await this.login(tx, businessId, clientAccountId);
      if (found.email === email) {
        throw new BadRequestException({
          code: 'SAME_EMAIL',
          message: 'This is already your sign-in email.',
        });
      }
      if (await this.isTaken(tx, businessId, found.id, email)) throw taken();
      return found;
    });
    const owner = { businessId, clientAccountId, attemptUserId: account.user.id };
    const issued = await this.codes.issue(owner, 'EMAIL', email);
    if (!issued.sent) {
      throw new HttpException(
        {
          code: 'CODE_WAIT',
          message:
            issued.reason === 'gap'
              ? 'A code was just sent. Wait a minute before asking for another one.'
              : 'Too many codes today. Try again tomorrow.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.notify.send({
      template: 'client.email-change-code',
      to: email,
      businessId,
      data: { code: issued.code },
    });
    await this.audit.log(
      'portal.email_change_requested',
      { type: 'client_account', id: account.id },
      {},
    );
    return { ok: true };
  }

  /**
   * Step 2: the code. Cognito changes last inside the database transaction, so its failure rolls
   * the database back; if the commit fails after Cognito changed, Cognito is set back.
   */
  async verify(
    businessId: string,
    clientAccountId: string,
    email: string,
    code: string,
  ): Promise<void> {
    const account = await this.inFirm(businessId, (tx) =>
      this.login(tx, businessId, clientAccountId),
    );
    const owner = { businessId, clientAccountId, attemptUserId: account.user.id };
    const codeId = await this.codes.match(owner, 'EMAIL', email, code);
    if (!codeId) throw codeInvalid();
    const oldEmail = account.email;
    let cognitoChanged = false;
    try {
      await this.inFirm(businessId, async (tx) => {
        if (await this.isTaken(tx, businessId, account.id, email)) throw taken();
        if (!(await this.codes.consume(tx, codeId))) throw codeInvalid();
        const now = new Date();
        await tx.clientAccount.updateMany({
          where: { businessId, id: account.id },
          data: { email, emailVerifiedAt: now },
        });
        await this.audit.logIn(
          tx,
          'portal.email_changed',
          { type: 'client_account', id: account.id },
          {},
          { businessId },
        );
        try {
          await this.identity.updateContact('CLIENT', account.user.cognitoSub, {
            email,
            emailVerified: true,
          });
        } catch (e) {
          this.logger.warn(
            `Sign-in email change for account ${account.id} not made: the login provider refused (${(e as Error).name})`,
          );
          throw new ServiceUnavailableException({
            code: 'EMAIL_CHANGE_FAILED',
            message:
              'We could not change your sign-in email. Nothing was changed. Try again later.',
          });
        }
        cognitoChanged = true;
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw taken();
      if (cognitoChanged) await this.restoreCognito(account.id, account.user.cognitoSub, oldEmail);
      throw e;
    }
    // users.email changes only in platform scope (the users_identity_columns trigger), as the
    // sign-up flow moves a login's email (SignUpService.moveLoginEmail): after the firm's change
    // committed, this one login's row by its id. If it fails, the portal account and the login
    // provider go back to the old email, so the change is still all or nothing.
    try {
      await this.database
        .forPlatform()
        .user.updateMany({ where: { id: account.user.id }, data: { email } });
    } catch (e) {
      await this.inFirm(businessId, (tx) =>
        tx.clientAccount.updateMany({
          where: { businessId, id: account.id, email },
          data: { email: oldEmail },
        }),
      ).catch((undo: unknown) =>
        this.logger.error(
          `Account ${account.id}: the portal account kept the new email after the login's change failed (${(undo as Error).name})`,
        ),
      );
      await this.restoreCognito(account.id, account.user.cognitoSub, oldEmail);
      if ((e as { code?: string }).code === 'P2002') throw taken();
      this.logger.warn(
        `Sign-in email change for account ${account.id} undone: the login's email was not saved (${(e as Error).name})`,
      );
      throw new ServiceUnavailableException({
        code: 'EMAIL_CHANGE_FAILED',
        message: 'We could not change your sign-in email. Nothing was changed. Try again later.',
      });
    }
    await this.notify
      .send({
        template: 'client.email-changed',
        to: oldEmail,
        businessId,
        data: { maskedEmail: maskEmail(email) },
      })
      .catch((e: unknown) =>
        this.logger.warn(
          `The changed-email notice for account ${account.id} was not sent (${(e as Error).name})`,
        ),
      );
  }

  /** The database refused after Cognito changed: Cognito goes back to the old address. */
  private async restoreCognito(accountId: string, sub: string, oldEmail: string) {
    try {
      await this.identity.updateContact('CLIENT', sub, { email: oldEmail, emailVerified: true });
    } catch (e) {
      this.logger.error(
        `Account ${accountId}: the login provider kept the new email after the database refused (${(e as Error).name})`,
      );
    }
  }
}
