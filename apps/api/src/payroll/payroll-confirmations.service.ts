import { Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  AnswerPayrollConfirmationRequest,
  MyPayrollConfirmation,
  PayrollMode,
  PayrollPeriodConfirmation,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database/database.module.js';
import { conflict, isUniqueViolation, memberNames } from '../workspaces/common.js';
import { iso, memberRefOf, type PayrollActor, reachWhere } from './payroll.mappers.js';
import { day, errors, inFirm } from './payroll.shared.js';

type Answer = z.output<typeof AnswerPayrollConfirmationRequest>;

const select = {
  id: true,
  runId: true,
  payrollClientId: true,
  status: true,
  changesNote: true,
  requestedAt: true,
  requestedByUserId: true,
  respondedByName: true,
  respondedAt: true,
  run: { select: { periodStart: true, periodEnd: true, payDate: true } },
  payrollClient: { select: { client: { select: { displayName: true } } } },
} satisfies Prisma.PayrollPeriodConfirmationSelect;
type Row = Prisma.PayrollPeriodConfirmationGetPayload<{ select: typeof select }>;

const confirmationExists = () =>
  conflict('CONFIRMATION_EXISTS', 'The client was already asked to confirm this pay period');
const alreadyAnswered = () => conflict('ALREADY_ANSWERED', 'This pay period was already answered');
const notEmployerMode = () =>
  conflict(
    'NOT_EMPLOYER_MODE',
    'In Firm mode the client answers in their portal: ask the client to confirm',
  );
const runCompleted = () =>
  conflict('RUN_STATE', 'This payroll run is completed: there is nothing left to confirm');

const base = (r: Row) => ({
  id: r.id,
  runId: r.runId,
  payrollClientId: r.payrollClientId,
  periodStart: day(r.run.periodStart) ?? '',
  periodEnd: day(r.run.periodEnd) ?? '',
  payDate: day(r.run.payDate) ?? '',
  status: r.status,
  changesNote: r.changesNote,
  requestedAt: r.requestedAt.toISOString(),
  respondedByName: r.respondedByName,
  respondedAt: iso(r.respondedAt),
});

interface Login {
  clientId: string;
  name: string;
  /** The Primary login and Authorized contacts answer; a Spouse login reads only. */
  answers: boolean;
}

/**
 * Payroll Review 3 Flow-N3 (contract in packages/types/src/payroll/confirmations.ts): the firm
 * asks the client to confirm a run's pay period; a client login answers No Changes or Submit
 * Changes in the portal. Awaiting until then: nothing ever answers for the client. The database
 * keeps an answer final and its responder and time with it. Staff reach only the runs of clients
 * assigned to them; the portal reaches only its own client's periods (404 otherwise). Audit rows
 * hold ids and the answer, never the client's note.
 */
@Injectable()
export class PayrollConfirmationsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  // ---------- The firm ----------

  async get(
    businessId: string,
    actor: PayrollActor,
    runId: string,
  ): Promise<PayrollPeriodConfirmation | null> {
    return inFirm(this.database, businessId, async (tx) => {
      await this.reachRun(tx, businessId, actor, runId);
      const row = await tx.payrollPeriodConfirmation.findFirst({
        where: { businessId, runId },
        select,
      });
      return row ? this.forFirm(tx, businessId, row) : null;
    });
  }

  /** Ask the client to confirm the run's pay period: Awaiting until a client login answers. */
  async request(
    businessId: string,
    actor: PayrollActor,
    runId: string,
  ): Promise<PayrollPeriodConfirmation> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        const run = await this.reachRun(tx, businessId, actor, runId);
        if (run.status === 'COMPLETED') throw runCompleted();
        if (await tx.payrollPeriodConfirmation.findFirst({ where: { businessId, runId } })) {
          throw confirmationExists();
        }
        const made = await tx.payrollPeriodConfirmation.create({
          data: {
            businessId,
            payrollClientId: run.payrollClientId,
            runId,
            requestedByUserId: actor.userId,
          },
          select,
        });
        await this.audit.logIn(tx, 'payroll.confirmation.requested', {
          type: 'payroll_run',
          id: runId,
        });
        return this.forFirm(tx, businessId, made);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw confirmationExists();
      throw error;
    }
  }

  /** The firm's payroll mode (Flow-N4): FIRM unless Payroll Settings say EMPLOYER. */
  async mode(businessId: string): Promise<PayrollMode> {
    return inFirm(this.database, businessId, (tx) => this.modeOf(tx, businessId));
  }

  /**
   * Flow-N4 with N3, Employer mode: the company runs its own payroll, so an authorized internal
   * contact (Owner, Admin, or the staff member the payroll is assigned to: whoever reaches the
   * run) answers No Changes or Submit Changes on the run itself. Asked and answered in one step
   * when nobody asked yet. Final, like a client's answer; it approves no timesheet and submits no
   * payroll. Firm mode refuses (409 NOT_EMPLOYER_MODE): there only the client answers.
   */
  async answerInternally(
    businessId: string,
    actor: PayrollActor,
    runId: string,
    body: Answer,
  ): Promise<PayrollPeriodConfirmation> {
    try {
      return await inFirm(this.database, businessId, async (tx) => {
        // The run first: another firm's run is 404 whatever this firm's mode.
        const run = await this.reachRun(tx, businessId, actor, runId);
        if ((await this.modeOf(tx, businessId)) !== 'EMPLOYER') throw notEmployerMode();
        if (run.status === 'COMPLETED') throw runCompleted();
        const names = await memberNames(tx, businessId, [actor.userId]);
        const who = (memberRefOf(names, actor.userId)?.name ?? 'Team member').trim().slice(0, 180);
        const answer = {
          status: body.answer,
          changesNote: body.answer === 'CHANGES_SUBMITTED' ? body.note : null,
          respondedByName: `${who} (internal)`,
          respondedAt: new Date(),
        };
        const found = await tx.payrollPeriodConfirmation.findFirst({
          where: { businessId, runId },
          select: { id: true, status: true },
        });
        let id: string;
        if (!found) {
          const made = await tx.payrollPeriodConfirmation.create({
            data: {
              businessId,
              payrollClientId: run.payrollClientId,
              runId,
              requestedByUserId: actor.userId,
              ...answer,
            },
            select: { id: true },
          });
          id = made.id;
        } else {
          if (found.status !== 'AWAITING') throw alreadyAnswered();
          const { count } = await tx.payrollPeriodConfirmation.updateMany({
            where: { businessId, id: found.id, status: 'AWAITING' },
            data: answer,
          });
          if (count === 0) throw alreadyAnswered();
          id = found.id;
        }
        await this.audit.logIn(
          tx,
          'payroll.confirmation.answered',
          { type: 'payroll_period_confirmation', id },
          { answer: body.answer, internal: true },
        );
        const row = await tx.payrollPeriodConfirmation.findFirstOrThrow({
          where: { businessId, id },
          select,
        });
        return this.forFirm(tx, businessId, row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw alreadyAnswered();
      throw error;
    }
  }

  private async modeOf(tx: TxClient, businessId: string): Promise<PayrollMode> {
    const s = await tx.payrollSettings.findUnique({
      where: { businessId },
      select: { mode: true },
    });
    return s?.mode ?? 'FIRM';
  }

  private async reachRun(tx: TxClient, businessId: string, actor: PayrollActor, runId: string) {
    const run = await tx.payrollRun.findFirst({
      where: { AND: [{ businessId, id: runId }, { payrollClient: reachWhere(actor) }] },
      select: { status: true, payrollClientId: true },
    });
    if (!run) throw errors.notFound();
    return run;
  }

  private async forFirm(
    tx: TxClient,
    businessId: string,
    row: Row,
  ): Promise<PayrollPeriodConfirmation> {
    const names = await memberNames(tx, businessId, [row.requestedByUserId]);
    return { ...base(row), requestedBy: memberRefOf(names, row.requestedByUserId) };
  }

  // ---------- The client's portal ----------

  /** The client's pay periods: Awaiting first, then answered ones, newest period first. */
  async listMine(businessId: string, clientAccountId: string): Promise<MyPayrollConfirmation[]> {
    return inFirm(this.database, businessId, async (tx) => {
      const me = await this.login(tx, businessId, clientAccountId);
      if (!me) return [];
      // A removed (archived) payroll asks nothing more: its periods leave the portal.
      const rows = await tx.payrollPeriodConfirmation.findMany({
        where: {
          businessId,
          payrollClient: { clientId: me.clientId, status: { not: 'ARCHIVED' } },
        },
        orderBy: [{ run: { periodEnd: 'desc' } }, { id: 'desc' }],
        take: 24,
        select,
      });
      const awaiting = rows.filter((r) => r.status === 'AWAITING');
      const answered = rows.filter((r) => r.status !== 'AWAITING');
      return [...awaiting, ...answered].map((r) => forClient(r, me));
    });
  }

  /** No Changes, or Submit Changes with what changed. An answer is final. */
  async answer(
    businessId: string,
    clientAccountId: string,
    id: string,
    body: Answer,
  ): Promise<MyPayrollConfirmation> {
    return inFirm(this.database, businessId, async (tx) => {
      const me = await this.login(tx, businessId, clientAccountId);
      if (!me) throw errors.notFound();
      const found = await tx.payrollPeriodConfirmation.findFirst({
        where: {
          businessId,
          id,
          payrollClient: { clientId: me.clientId, status: { not: 'ARCHIVED' } },
        },
        select: { id: true, status: true },
      });
      if (!found) throw errors.notFound();
      if (!me.answers) throw errors.forbidden();
      if (found.status !== 'AWAITING') throw alreadyAnswered();
      // Only an Awaiting row changes: a second answer at the same moment finds none.
      const { count } = await tx.payrollPeriodConfirmation.updateMany({
        where: { businessId, id, status: 'AWAITING' },
        data: {
          status: body.answer,
          changesNote: body.answer === 'CHANGES_SUBMITTED' ? body.note : null,
          respondedByClientAccountId: clientAccountId,
          respondedByName: me.name,
          respondedAt: new Date(),
        },
      });
      if (count === 0) throw alreadyAnswered();
      await this.audit.logIn(
        tx,
        'payroll.confirmation.answered',
        { type: 'payroll_period_confirmation', id },
        { answer: body.answer },
      );
      const row = await tx.payrollPeriodConfirmation.findFirstOrThrow({
        where: { businessId, id },
        select,
      });
      return forClient(row, me);
    });
  }

  private async login(
    tx: TxClient,
    businessId: string,
    clientAccountId: string,
  ): Promise<Login | null> {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: clientAccountId },
      select: { clientId: true, portalRole: true, user: { select: { name: true } } },
    });
    if (!account?.clientId) return null;
    const name = account.user.name.trim().slice(0, 200) || 'Client';
    return { clientId: account.clientId, name, answers: account.portalRole !== 'SPOUSE' };
  }
}

function forClient(r: Row, me: Login): MyPayrollConfirmation {
  return {
    ...base(r),
    clientName: r.payrollClient.client.displayName,
    canAnswer: me.answers && r.status === 'AWAITING',
  };
}
