import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  type ClientFiscalYear,
  fiscalMonthDays,
  type UpdateClientFiscalYearRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { clientReach, type ComplianceActor } from './compliance.mappers.js';
import { errors, inFirm } from './compliance.shared.js';

const FIELDS = ['fiscalYearEndMonth', 'fiscalYearEndDay', 'priorYearTaxYear'] as const;

type Body = z.output<typeof UpdateClientFiscalYearRequest>;
type Facts = Pick<ClientFiscalYear, (typeof FIELDS)[number]>;
/** Who changed the facts: a member (STAFF) or the client's primary login (PORTAL). */
type Changer = { via: 'STAFF'; userId: string } | { via: 'PORTAL' };

const primaryOnly = () =>
  new ForbiddenException({
    code: 'FORBIDDEN',
    message: 'Only the main login of this account can change this',
  });

/**
 * Compliance Review 3, D02: a client's fiscal year-end and prior-year liability tax year. Staff
 * with the Compliance edit right (Owners and Admins choose who has it in Users & Roles) and the
 * client's primary portal login change the same saved compliance facts the rules read; every
 * change is audited with its actor, fields, and before and after values.
 */
@Injectable()
export class ComplianceFiscalYearService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  get(businessId: string, actor: ComplianceActor, clientId: string): Promise<ClientFiscalYear> {
    return inFirm(this.database, businessId, async (tx) =>
      this.view(tx, businessId, await this.reached(tx, businessId, actor, clientId), 'STAFF'),
    );
  }

  update(
    businessId: string,
    actor: ComplianceActor,
    clientId: string,
    body: Body,
  ): Promise<ClientFiscalYear> {
    return inFirm(this.database, businessId, async (tx) =>
      this.write(tx, businessId, await this.reached(tx, businessId, actor, clientId), body, {
        via: 'STAFF',
        userId: actor.userId,
      }),
    );
  }

  /** The portal: the session's own client (a spouse login reads; an authorized login does not). */
  getMine(businessId: string, clientAccountId: string): Promise<ClientFiscalYear> {
    return inFirm(this.database, businessId, async (tx) =>
      this.view(tx, businessId, await this.mine(tx, businessId, clientAccountId, false), 'PORTAL'),
    );
  }

  updateMine(businessId: string, clientAccountId: string, body: Body): Promise<ClientFiscalYear> {
    return inFirm(this.database, businessId, async (tx) =>
      this.write(tx, businessId, await this.mine(tx, businessId, clientAccountId, true), body, {
        via: 'PORTAL',
      }),
    );
  }

  /** The client, when the member reaches it (Staff: assigned to them); 404 otherwise. */
  private async reached(tx: TxClient, businessId: string, actor: ComplianceActor, id: string) {
    const client = await tx.client.findFirst({
      where: { businessId, id, ...clientReach(actor) },
      select: { id: true },
    });
    if (!client) throw errors.notFound();
    return client.id;
  }

  private async mine(tx: TxClient, businessId: string, clientAccountId: string, change: boolean) {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { clientId: true, portalRole: true },
    });
    if (!account?.clientId) throw errors.notFound();
    if (account.portalRole === 'AUTHORIZED' || (change && account.portalRole !== 'PRIMARY')) {
      throw primaryOnly();
    }
    return account.clientId;
  }

  private async view(tx: TxClient, businessId: string, clientId: string, via: Changer['via']) {
    const row = await tx.clientComplianceFacts.findUnique({
      where: { businessId_clientId: { businessId, clientId } },
    });
    await this.audit.logIn(
      tx,
      'client.compliance-facts.viewed',
      { type: 'client', id: clientId },
      { clientId, via },
    );
    return toFiscalYear(clientId, row);
  }

  private async write(
    tx: TxClient,
    businessId: string,
    clientId: string,
    body: Body,
    by: Changer,
  ): Promise<ClientFiscalYear> {
    const row = await tx.clientComplianceFacts.findUnique({
      where: { businessId_clientId: { businessId, clientId } },
    });
    const before = toFiscalYear(clientId, row);
    // A liability amount and its tax year go together (the database refuses one without the other).
    if (body.priorYearTaxYear !== null && !before.hasPriorYearLiability) {
      throw errors.invalid(
        'priorYearTaxYear',
        'No prior-year liability amount is on file yet, so its year cannot be set',
      );
    }
    if (body.priorYearTaxYear === null && before.hasPriorYearLiability) {
      throw errors.invalid(
        'priorYearTaxYear',
        'The prior-year liability on file needs its tax year',
      );
    }
    const month = body.fiscalYearEndMonth;
    const next: Facts = {
      fiscalYearEndMonth: month,
      fiscalYearEndDay: month === null ? null : (body.fiscalYearEndDay ?? fiscalMonthDays(month)),
      priorYearTaxYear: body.priorYearTaxYear,
    };
    const fields = FIELDS.filter((f) => before[f] !== next[f]);
    if (fields.length === 0) return before;
    // The last member to change the facts; a client's change clears it (the audit names them).
    const updatedByUserId = by.via === 'STAFF' ? by.userId : null;
    // Not an upsert: the database checks the row an insert would add even when one exists, and
    // a liability amount on file is not part of this form.
    const data = { ...next, updatedByUserId };
    const saved = row
      ? await tx.clientComplianceFacts.update({
          where: { businessId_clientId: { businessId, clientId } },
          data,
        })
      : await tx.clientComplianceFacts.create({ data: { businessId, clientId, ...data } });
    await this.audit.logIn(
      tx,
      'client.compliance-facts.updated',
      { type: 'client', id: clientId },
      {
        clientId,
        via: by.via,
        fields,
        changes: Object.fromEntries(fields.map((f) => [f, { from: before[f], to: next[f] }])),
      },
    );
    return toFiscalYear(clientId, saved);
  }
}

function toFiscalYear(
  clientId: string,
  row: {
    fiscalYearEndMonth: number | null;
    fiscalYearEndDay: number | null;
    priorYearTaxYear: number | null;
    priorYearTaxLiabilityCents: number | null;
    updatedAt: Date;
  } | null,
): ClientFiscalYear {
  return {
    clientId,
    fiscalYearEndMonth: row?.fiscalYearEndMonth ?? null,
    fiscalYearEndDay: row?.fiscalYearEndMonth ? row.fiscalYearEndDay : null,
    priorYearTaxYear: row?.priorYearTaxYear ?? null,
    hasPriorYearLiability: row?.priorYearTaxLiabilityCents != null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}
