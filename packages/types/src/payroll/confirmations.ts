import { z } from 'zod';
import { type ApiRequest, parseInput } from '../client.js';
import { portalMe } from '../clients/client.js';
import { MemberRef } from '../clients/schemas.js';
import { text } from '../clients/text.js';
import { PayrollConfirmationStatus, PayrollMode } from '../db-enums.js';
import { PayrollRunId } from './schemas.js';

// Payroll Review 3 Flow-N3: the client confirms each pay period from the portal. The firm asks
// for it on a run (POST /business/payroll/runs/{id}/confirmation); it is Awaiting until a client
// login answers No Changes, or Submit Changes with what changed. Silence never counts as
// approval, an answer is final (the database refuses a second one), and the row keeps who
// answered and when. It approves no timesheet and submits no payroll: it only tells the firm.
// Portal routes /api/v1/portal/{firmSlug}/me/payroll-confirmations; the client comes from the
// session. Every login of the client reads; the Primary login and Authorized contacts answer, a
// Spouse login is 403.

const DateTime = z.iso.datetime({ offset: true });
const CalendarDate = z.iso.date();

export const PayrollConfirmationId = z.uuid();

/** One pay period's confirmation, as the firm sees it on the run. */
export const PayrollPeriodConfirmation = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  payrollClientId: z.uuid(),
  periodStart: CalendarDate,
  periodEnd: CalendarDate,
  payDate: CalendarDate,
  status: PayrollConfirmationStatus,
  /** What the client said changed (Submit Changes only). */
  changesNote: z.string().nullable(),
  requestedAt: DateTime,
  requestedBy: MemberRef.nullable(),
  /** The client login's name when it answered; null while Awaiting. */
  respondedByName: z.string().nullable(),
  respondedAt: DateTime.nullable(),
});
export type PayrollPeriodConfirmation = z.infer<typeof PayrollPeriodConfirmation>;

/** GET or POST .../runs/{id}/confirmation: the run's confirmation, null before the firm asks. */
export const PayrollRunConfirmation = z.object({
  confirmation: PayrollPeriodConfirmation.nullable(),
  /**
   * Flow-N4 with N3: the firm's payroll mode. In EMPLOYER mode the company runs its own payroll,
   * so an authorized internal contact (Owner, Admin or the payroll's assigned staff member)
   * answers the pay-period confirmation on the run itself instead of a client portal login.
   */
  mode: PayrollMode.optional(),
});
export type PayrollRunConfirmation = z.infer<typeof PayrollRunConfirmation>;

/** One pay period as the client sees it: no staff names. */
export const MyPayrollConfirmation = PayrollPeriodConfirmation.omit({ requestedBy: true }).extend({
  /** The firm's client the payroll is for (a client may have one payroll; the name helps). */
  clientName: z.string(),
  /** False for a Spouse login (reads only) and once it is answered. */
  canAnswer: z.boolean(),
});
export type MyPayrollConfirmation = z.infer<typeof MyPayrollConfirmation>;

/** GET .../payroll-confirmations: Awaiting first, then the answered ones, newest period first. */
export const MyPayrollConfirmationList = z.object({ items: z.array(MyPayrollConfirmation) });
export type MyPayrollConfirmationList = z.infer<typeof MyPayrollConfirmationList>;

/**
 * POST .../payroll-confirmations/{id}: No Changes, or Submit Changes with what changed (1 to 2000
 * characters). An answered one is 409 ALREADY_ANSWERED.
 */
export const AnswerPayrollConfirmationRequest = z.discriminatedUnion('answer', [
  z.strictObject({ answer: z.literal('NO_CHANGES') }),
  z.strictObject({
    answer: z.literal('CHANGES_SUBMITTED'),
    note: text(2000, 'many', 'Say what changed this pay period'),
  }),
]);
export type AnswerPayrollConfirmationRequest = z.input<typeof AnswerPayrollConfirmationRequest>;

const post = (body: unknown) => ({ method: 'POST', body });

/** The firm's side, merged into `api.payroll`. */
export function payrollConfirmationRoutes(request: ApiRequest) {
  const one = (runId: string) =>
    `/business/payroll/runs/${parseInput(PayrollRunId, runId)}/confirmation`;
  return {
    /** The run's confirmation (null before the firm asks the client). */
    confirmation: async (runId: string): Promise<PayrollPeriodConfirmation | null> =>
      (await request(PayrollRunConfirmation, one(runId))).confirmation,
    /** Ask the client to confirm the run's pay period (409 CONFIRMATION_EXISTS once asked). */
    requestConfirmation: async (runId: string): Promise<PayrollPeriodConfirmation | null> =>
      (await request(PayrollRunConfirmation, one(runId), post({}))).confirmation,
    /**
     * Employer mode only (409 NOT_EMPLOYER_MODE otherwise): an authorized internal contact
     * answers No Changes or Submit Changes on the run. Final, like a client's answer.
     */
    answerConfirmationInternally: async (
      runId: string,
      body: AnswerPayrollConfirmationRequest,
    ): Promise<PayrollPeriodConfirmation | null> =>
      (await request(PayrollRunConfirmation, `${one(runId)}/answer`, post(body))).confirmation,
  };
}

/** `api.myPayrollConfirmations(slug)`: the signed-in client's pay periods to confirm (portal). */
export function createMyPayrollConfirmationsClient(request: ApiRequest, firmSlug: string) {
  const base = () => `${portalMe(firmSlug)}/payroll-confirmations`;
  return {
    list: async (): Promise<MyPayrollConfirmation[]> =>
      (await request(MyPayrollConfirmationList, base())).items,
    answer: (id: string, body: AnswerPayrollConfirmationRequest): Promise<MyPayrollConfirmation> =>
      request(
        MyPayrollConfirmation,
        `${base()}/${parseInput(PayrollConfirmationId, id)}`,
        post(parseInput(AnswerPayrollConfirmationRequest, body)),
      ),
  };
}
export type MyPayrollConfirmationsClient = ReturnType<typeof createMyPayrollConfirmationsClient>;
