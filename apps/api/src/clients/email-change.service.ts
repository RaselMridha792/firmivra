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
import { httpError } from '../auth/auth-errors.js';
import {
  AuthFlowError,
  IDENTITY_PROVIDER,
  type IdentityProvider,
} from '../auth/identity/identity-provider.js';
import { VerificationCodesService } from '../client-auth/verification-codes.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { NOTIFY_SERVICE, type NotifyService } from '../notify/notify.types.js';
import { endClientLinks } from '../intake-link/client-link.js';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const taken = () =>
  new ConflictException({
    code: 'EMAIL_TAKEN',
    message: 'Another login already uses this email. Choose a different email.',
  });
const wrongPassword = () =>
  new BadRequestException({
    code: 'VALIDATION_FAILED',
    message: 'Your current password is not right',
    details: [{ path: 'currentPassword', message: 'Your current password is not right' }],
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
 *
 * The lead's Dec 13 review: the current password comes first, so a stolen session or an unlocked
 * device can't move the sign-in email; the answer never says whether another login has the email
 * (that address gets a notice instead of a code); and after the change every session of the login
 * ends, on every device.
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
    @Inject(ENV) private readonly env: Env,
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
        business: { select: { slug: true } },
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

  /**
   * The login's password, checked with a fresh sign-in to the client pool; the tokens a completed
   * sign-in makes are revoked at once. MFA asked means the password was right.
   */
  private async passwordOk(sub: string, password: string): Promise<boolean> {
    try {
      const step = await this.identity.signIn('CLIENT', sub, password);
      if (step.kind === 'tokens' && step.tokens.refreshToken) {
        await this.identity.revoke('CLIENT', step.tokens.refreshToken);
      }
      return true;
    } catch (error) {
      if (!(error instanceof AuthFlowError)) throw error;
      if (error.code === 'INVALID_CREDENTIALS') return false;
      throw httpError(error.code);
    }
  }

  /**
   * Step 1: the current password, then a code to the new address. An address another login uses
   * gets an "already in use" notice instead, with the same answer and the same limits, so the
   * client can't learn which emails have logins. `verify` still refuses a taken address.
   */
  async request(
    businessId: string,
    clientAccountId: string,
    email: string,
    currentPassword: string,
  ): Promise<{ ok: true }> {
    const { account, inUse } = await this.inFirm(businessId, async (tx) => {
      const found = await this.login(tx, businessId, clientAccountId);
      if (found.email === email) {
        throw new BadRequestException({
          code: 'SAME_EMAIL',
          message: 'This is already your sign-in email.',
        });
      }
      return { account: found, inUse: await this.isTaken(tx, businessId, found.id, email) };
    });
    if (!(await this.passwordOk(account.user.cognitoSub, currentPassword))) {
      await this.audit.log(
        'portal.email_change_failed',
        { type: 'client_account', id: account.id },
        { reason: 'CURRENT_PASSWORD' },
        { businessId },
      );
      throw wrongPassword();
    }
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
    // A taken address: the code is never sent, so it can't be used; verify refuses it anyway.
    await this.notify.send(
      inUse
        ? {
            template: 'client.email-in-use',
            to: email,
            businessId,
            data: {
              signInLink: `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${account.business.slug}/sign-in`,
            },
          }
        : {
            template: 'client.email-change-code',
            to: email,
            businessId,
            data: { code: issued.code },
          },
    );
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
        // R2-19b/21: a secure link emailed to the old address no longer opens the client's forms.
        if (account.clientId) await endClientLinks(tx, businessId, account.clientId);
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
          // The call can fail after the provider applied the new email (a timeout, a lost
          // answer): set the old one back, so the login and the database can't disagree.
          cognitoChanged = true;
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
    // Every session of this login ends, on every device (this one too): the client signs in
    // again with the new email. The provider never throws here.
    await this.identity.signOutUser('CLIENT', account.user.cognitoSub);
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

  /**
   * The change didn't go through after Cognito may have applied it: Cognito goes back to the old
   * address. Setting the old address again is harmless when Cognito never changed, so this runs
   * whenever Cognito might have, and is tried twice.
   */
  private async restoreCognito(accountId: string, sub: string, oldEmail: string) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await this.identity.updateContact('CLIENT', sub, { email: oldEmail, emailVerified: true });
        return;
      } catch (e) {
        if (attempt === 2) {
          this.logger.error(
            `Account ${accountId}: the login provider may still have the new email after the change failed (${(e as Error).name})`,
          );
        }
      }
    }
  }
}
