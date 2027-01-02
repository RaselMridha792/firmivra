import type { Logger } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { Email } from '@firmivra/types';
import type { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config/env.js';
import type { NotifyService } from '../notify/notify.types.js';

// Intake Form Settings > Notify additional emails (Octavia's I7): when a client submits an intake
// form, the addresses the firm listed get a short notice with the form's title and a link to the
// workspace. Intake guide A SH-05.1 to SH-05.3: the client's name is the only client detail (no
// answers, files, amounts or download links), with one link behind sign-in; Reply-To is the
// client (SH-06.2). Assigned staff and the firm keep their own bell items (intake.submitted).

/**
 * SH-06.3, Intake guide A (#74): what became of a batch of sends, for History. `notify.send`
 * returns nothing when it sent nothing (the recipient turned that email off, or EMAIL_MODE=log),
 * so only a send with a result counts as sent.
 */
export function sendCounts(results: readonly PromiseSettledResult<unknown>[]): {
  sent: number;
  skipped: number;
  failed: number;
} {
  const failed = results.filter((r) => r.status === 'rejected').length;
  const sent = results.filter((r) => r.status === 'fulfilled' && r.value != null).length;
  return { sent, skipped: results.length - failed - sent, failed };
}

export interface SubmittedNoticeDeps {
  database: Database;
  notify: NotifyService;
  env: Env;
  logger: Logger;
  /** SH-06.3: the result of each send, in the intake's history (the delivery log). */
  audit: AuditService;
}

/**
 * Sends the notice to each listed address after the submit committed. A failed send is logged
 * with the intake's id only and never undoes the submit.
 */
export async function sendSubmittedNotice(
  deps: SubmittedNoticeDeps,
  businessId: string,
  intakeId: string,
  /** The address the client submitted from (portal login or lead), for Reply-To. */
  clientEmail: string | null = null,
  /**
   * The office emails the caller sent itself (a website form's), counted in the same row; an
   * address on them gets no second email.
   */
  others: readonly { to: string; result: PromiseSettledResult<unknown> }[] = [],
): Promise<void> {
  try {
    const { emails, title, clientName } = await deps.database.withScope(
      { kind: 'business', businessId },
      async (tx) => {
        const [settings, intake] = await Promise.all([
          tx.intakeSettings.findUnique({
            where: { businessId },
            select: { notifyAdditionalEmails: true },
          }),
          tx.intake.findFirst({
            where: { businessId, id: intakeId },
            select: {
              form: { select: { title: true } },
              engagement: { select: { client: { select: { displayName: true } } } },
              lead: { select: { firstName: true, lastName: true } },
            },
          }),
        ]);
        // Settings are lazy-created by the settings screen. A submit can happen first, so the
        // company contact must still receive the default firm-master notice when no row exists.
        // An existing empty list is intentional: the firm removed the master email there.
        let emails = settings?.notifyAdditionalEmails;
        if (!emails) {
          const firm = await tx.businessSettings.findUnique({
            where: { businessId },
            select: { contactEmail: true },
          });
          const contact = Email.safeParse(firm?.contactEmail ?? '');
          emails = contact.success ? [contact.data] : [];
        }
        const told = new Set(others.map((o) => o.to.toLowerCase()));
        return {
          emails: emails.filter((to) => !told.has(to.toLowerCase())),
          title: intake?.form?.title ?? 'An intake form',
          clientName:
            (
              intake?.engagement?.client.displayName ??
              [intake?.lead?.firstName, intake?.lead?.lastName].filter(Boolean).join(' ')
            ).trim() || null,
        };
      },
    );
    if (emails.length === 0 && others.length === 0) {
      await deps.audit.log(
        'intake.office_notified',
        { type: 'intake', id: intakeId },
        { sent: 0, failed: 0, reason: 'NO_RECIPIENT' },
        { businessId },
      );
      return;
    }
    const replyTo = clientEmail && Email.safeParse(clientEmail).success ? clientEmail : null;
    // Intake Forms Review 3 (IF-N2): the exact record, behind Firmivra sign-in (the app opens it
    // only for staff who may see it); the email itself carries no answers, files or no-login link.
    const link = `${deps.env.APP_BASE_URL.replace(/\/+$/, '')}/intake-forms/${intakeId}`;
    const own = await Promise.allSettled(
      emails.map((to) =>
        deps.notify.send({
          template: 'intake.submitted-notice',
          to,
          businessId,
          data: { formTitle: title, link, clientName },
          ...(replyTo ? { replyTo } : {}),
        }),
      ),
    );
    const notSent = sendCounts(own).failed;
    if (notSent > 0)
      deps.logger.warn(`Intake ${intakeId}: ${notSent} additional notice email(s) not sent`);
    const counts = sendCounts([...others.map((o) => o.result), ...own]);
    // Counts only: never the addresses or the client's details.
    await deps.audit.log(
      'intake.office_notified',
      { type: 'intake', id: intakeId },
      { ...counts, replyToClient: replyTo !== null },
      { businessId },
    );
  } catch (error) {
    deps.logger.warn(
      `Intake ${intakeId}: additional notice not sent (${(error as Error)?.name ?? 'Error'})`,
    );
    await deps.audit
      .log(
        'intake.office_notified',
        { type: 'intake', id: intakeId },
        { sent: 0, failed: 1, reason: 'ERROR' },
        { businessId },
      )
      .catch(() => undefined);
  }
}

/**
 * Intake Forms Review Two (her line 421, "confirmation notification where enabled"): Intake Form
 * Settings > Send confirmation email to client (on until the firm turns it off). After the submit
 * committed, the person who sent the form gets a plain "we received your form" (the form's title
 * and the firm's name, never an answer) at `to`: the client's portal login email, or the lead's.
 * A failed send is logged with the intake's id only and never undoes the submit.
 */
export async function sendClientConfirmation(
  deps: SubmittedNoticeDeps,
  businessId: string,
  intakeId: string,
  to: string | null,
): Promise<void> {
  if (!to) return;
  try {
    const { on, title } = await deps.database.withScope(
      { kind: 'business', businessId },
      async (tx) => {
        const [settings, intake] = await Promise.all([
          tx.intakeSettings.findUnique({
            where: { businessId },
            select: { sendClientConfirmation: true },
          }),
          tx.intake.findFirst({
            where: { businessId, id: intakeId },
            select: { form: { select: { title: true } } },
          }),
        ]);
        return {
          on: settings?.sendClientConfirmation ?? true,
          title: intake?.form?.title ?? 'your intake form',
        };
      },
    );
    if (!on) return;
    await deps.notify.send({
      template: 'intake.received',
      to,
      businessId,
      data: { formTitle: title },
    });
  } catch (error) {
    deps.logger.warn(
      `Intake ${intakeId}: client confirmation not sent (${(error as Error)?.name ?? 'Error'})`,
    );
  }
}
