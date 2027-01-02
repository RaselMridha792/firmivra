import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import {
  type ActionMessage,
  type AssignedFormEvent,
  type AssignedFormRecord,
  COUNTED_UPLOAD_STATUSES,
  type FormFileLink,
  type IntakeFormDefinition,
  type IntakeStatus,
  intakeFields,
  intakeReminderSkipWords,
  shownIntakeKeys,
  submissionIdOf,
  type FormNote,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { readDefinition } from '../intake/intake-forms.js';
import { maskStoredNumbers } from '../intake/intake-numbers.js';
import { REPORT_FILES, type ReportFiles } from '../reports/report-files.js';
import { recordTemplateUse, requireEmailTemplate } from '../templates/template-use.js';
import { checkAssignee, conflict, memberNames, notFound, toDay } from '../workspaces/common.js';
import { renderIntakePdf } from './intake-pdf.js';
import {
  type DeliveryOutcome,
  goesByEmail,
  IntakeSendService,
  LEAD_EMAIL_FAILED,
  maskEmail,
} from './intake-send.service.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { checkDue, chosenExpiry } from './intake-expiry.js';
import { newLeadLink } from './lead-link.js';
import { endClientLink, linkOpensIn } from '../intake-link/client-link.js';
import {
  bounceWords,
  type EmailEventResult,
  emailEventsOf,
  eventKeyOf,
} from '../notifications/email-events/email-outcomes.js';
import { rowInclude, toRow } from './intake-workspace.service.js';
import type { UpdateAssignedBody } from './workspace-input.js';
import { day, iso, reachOf } from './workspace.common.js';

type Out<S extends z.ZodType> = z.output<S>;
type EventKind = AssignedFormEvent['kind'];

/** Statuses a reminder or a resend reaches: the recipient can still fill the form in. */
const FILLABLE: IntakeStatus[] = ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'];
const SUBMITTED: IntakeStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'];

const invalidStatus = () => conflict('INVALID_STATUS', 'Not possible in this status');
const invalid = (message: string) =>
  new BadRequestException({ code: 'VALIDATION_FAILED', message });

const recordInclude = {
  ...rowInclude,
  form: {
    select: {
      ...rowInclude.form.select,
      version: true,
      definition: true,
      service: { select: { id: true, name: true, kind: true } },
    },
  },
  completedBy: { select: { userId: true, user: { select: { name: true } } } },
  submissions: {
    orderBy: { version: 'desc' },
    select: { version: true, answers: true, submittedAt: true },
  },
} satisfies Prisma.IntakeInclude;
type RecordRow = Prisma.IntakeGetPayload<{ include: typeof recordInclude }>;

/** What each audited action shows as in the history (the audit log keeps ids and field names). */
const EVENTS: Record<string, { kind: EventKind; label: string }> = {
  'intake.sent': { kind: 'SENT', label: 'Form sent' },
  'intake.resent': { kind: 'RESENT', label: 'Form resent' },
  'intake.reminded': { kind: 'REMINDER', label: 'Reminder sent' },
  // The schedule job (intake-schedule.jobs.ts).
  'intake.first_reminder_sent': { kind: 'REMINDER', label: 'First reminder sent' },
  'intake.final_reminder_sent': { kind: 'REMINDER', label: 'Final reminder sent' },
  'intake.expired': { kind: 'EXPIRED', label: 'Form expired' },
  'intake.step_saved': { kind: 'SAVED', label: 'Progress saved' },
  'intake.submitted': { kind: 'SUBMITTED', label: 'Form submitted' },
  'intake.review_started': { kind: 'REVIEW_STARTED', label: 'Review started' },
  'intake.correction_requested': { kind: 'REVISION_REQUESTED', label: 'Revision requested' },
  'intake.unlocked': { kind: 'REVISION_REQUESTED', label: 'Unlocked for changes' },
  'intake.completed': { kind: 'COMPLETED', label: 'Marked reviewed' },
  'intake.archived': { kind: 'ARCHIVED', label: 'Form archived' },
  // Intake Forms Review 3, R2-19b/21.
  'intake.link_turned_off': { kind: 'LINK_OFF', label: 'Secure link turned off' },
};
const COMMUNICATION: EventKind[] = ['SENT', 'RESENT', 'REMINDER'];

/** Why the schedule job held a reminder back (intake-schedule.jobs.ts stopReason). */
const STOPPED: Record<string, string> = {
  LEAD_CLOSED: 'the lead is closed',
  ENGAGEMENT_CLOSED: 'the service is closed',
  PORTAL_LOCKED: 'the client portal is locked',
  NO_PORTAL_LOGIN: 'the client has no portal sign-in',
};

/** What a delivery that did not (yet) reach the recipient says in History (19b). */
const UNDELIVERED: Record<string, string> = {
  NO_PORTAL_LOGIN: 'the client has no portal sign-in',
  WRITE_FAILED: 'a problem on our side',
  NOT_OPEN: 'the form is no longer open',
  NO_EMAIL_ADDRESS: 'the portal login has no email address',
  LEAD_EMAIL_FAILED: 'the email could not be sent',
  // Clients Review 3 R01: skipped on purpose.
  EMAIL_OFF: 'the client turned off these emails',
  EMAIL_LOG_ONLY: 'email is not switched on for this site',
};

/**
 * Intake guide A SH-06.3: the office email's result after a submit, in History (counts only).
 */
export function officeNoticeLabel(metadata: unknown): string {
  const m = (metadata ?? {}) as {
    sent?: number;
    skipped?: number;
    failed?: number;
    reason?: string;
  };
  const sent = m.sent ?? 0;
  const skipped = m.skipped ?? 0;
  const failed = m.failed ?? 0;
  if (m.reason === 'NO_RECIPIENT') return 'Office email not sent: no notification address is set';
  // #74: only an email that went out counts. A skipped one is said neutrally (#74 review, Dec 17):
  // the recipient may have turned it off, or email sending is off (EMAIL_MODE=log).
  if (sent === 0 && failed === 0 && skipped > 0) return 'Office email not sent: it was skipped';
  if (failed > 0 && sent === 0) return 'Office email could not be sent';
  const notSent = [
    failed > 0 ? `not sent to ${failed}` : '',
    skipped > 0 ? `skipped for ${skipped}` : '',
  ].filter(Boolean);
  if (notSent.length) return `Office email sent to ${sent}, ${notSent.join(', ')}`;
  return sent === 1 ? 'Office notified by email' : `Office notified by email (${sent})`;
}

/**
 * R2-19b/21: the form's emailed secure link as the record shows it: on while it opens the form
 * (linkOpensIn, the rule IntakeLinkService applies: a client's only while the client can still
 * act on it), the form and the link not expired. `expiresAt` while a link is kept (Turn off ends
 * it).
 */
function secureLinkOf(row: {
  status: IntakeStatus;
  leadId: string | null;
  expiresAt: Date | null;
  accessTokenHash: string | null;
  accessTokenExpiresAt: Date | null;
}): AssignedFormRecord['secureLink'] {
  const expiresAt = row.accessTokenHash ? row.accessTokenExpiresAt : null;
  const now = Date.now();
  const active =
    expiresAt !== null &&
    expiresAt.getTime() > now &&
    linkOpensIn(row.status, row.leadId !== null) &&
    (row.expiresAt === null || row.expiresAt.getTime() > now);
  return { active, expiresAt: expiresAt?.toISOString() ?? null };
}

/**
 * A Resend or Remind in History, with its true result (19b). Older rows: delivered only. Clients
 * Review 3 R01: an email the mail service took says Delivered or Bounced once its event arrives
 * (`event`); until then it says what the send said.
 */
function nudgeLabel(action: string, metadata: unknown, event?: EmailEventResult): string {
  const m = (metadata ?? {}) as {
    delivered?: boolean;
    status?: string;
    code?: string;
    channel?: string;
  };
  const what = action === 'intake.resent' ? 'Form resent' : 'Reminder sent';
  const which = action === 'intake.resent' ? 'Resend' : 'Reminder';
  if (event?.status === 'BOUNCED') return `${which} email bounced: ${bounceWords(event.code)}`;
  if (event?.status === 'DELIVERED') return `${what}: the email was delivered`;
  if (m.status === 'RETRYING') return `${what}: the email is being tried again`;
  // R01: the portal notice is there, but no email went: never "Form resent" alone.
  if (m.status === 'SKIPPED') {
    const why = m.code ? UNDELIVERED[m.code] : undefined;
    return `${what} in the portal; no email${why ? `: ${why}` : ''}`;
  }
  if (m.status === 'FAILED' || m.delivered === false) {
    const why = m.code ? UNDELIVERED[m.code] : undefined;
    return `${which} not delivered${why ? `: ${why}` : ''}`;
  }
  if (m.channel === 'PORTAL') return `${what} in the portal; this form is not emailed`;
  return what;
}

/** A skipped reminder in History: the order rules' words (10c) or the job's stop reason. */
function skippedLabel(metadata: unknown): string {
  const m = (metadata ?? {}) as { kind?: string; reason?: string };
  const kind = m.kind === 'FINAL' ? 'FINAL' : 'FIRST';
  if (m.reason === 'AFTER_FINAL' || m.reason === 'AFTER_EXPIRY' || m.reason === 'TOO_SOON') {
    return intakeReminderSkipWords(kind, m.reason);
  }
  const why = m.reason ? STOPPED[m.reason] : undefined;
  return `${kind === 'FINAL' ? 'Final' : 'First'} reminder skipped${why ? `: ${why}` : ''}`;
}

/** A stable id for an event read from the intake's own dates (no audit row behind it). */
function eventId(intakeId: string, kind: string, at: Date): string {
  const h = createHash('sha256').update(`${intakeId}:${kind}:${at.toISOString()}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Intake Review 2 24b-i: a note as the record and the add answer show it. */
const noteSelect = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { userId: true, user: { select: { name: true } } } },
} satisfies Prisma.IntakeFormNoteSelect;
const toFormNote = (
  n: Prisma.IntakeFormNoteGetPayload<{ select: typeof noteSelect }>,
): FormNote => ({
  id: n.id,
  text: n.body,
  by: { userId: n.author.userId, name: n.author.user.name },
  at: n.createdAt.toISOString(),
});

/**
 * One assigned form (Frame 3): the record (header, Submission Summary, documents, history), the
 * row More menu (assign, dates, resend, remind, archive) and Export PDF. Staff reach the forms of
 * their own clients and leads and those assigned to them (404 otherwise). Notes are staff-only
 * (intake_form_notes, 24b-i).
 */
@Injectable()
export class IntakeRecordService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly sender: IntakeSendService,
    @Inject(REPORT_FILES) private readonly files: ReportFiles,
  ) {}

  private inFirm<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId: tenant.businessId }, fn);
  }

  /** The intake as the member reaches it, locked FOR UPDATE when it is about to change. */
  private async find(
    tx: TxClient,
    tenant: TenantContext,
    userId: string,
    id: string,
    lock = false,
  ): Promise<RecordRow> {
    const businessId = tenant.businessId;
    if (lock) {
      await tx.$executeRaw`SELECT 1 FROM intakes
        WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    }
    const row = await tx.intake.findFirst({
      where: { AND: [{ businessId, id, status: { not: 'DRAFT' } }, reachOf(tenant, userId)] },
      include: recordInclude,
    });
    if (!row) throw notFound();
    return row;
  }

  private definitionOf(row: RecordRow): IntakeFormDefinition | null {
    if (row.form.service.kind === 'OTHER') return null;
    try {
      return readDefinition(row.form, row.form.service.kind);
    } catch {
      return null;
    }
  }

  private async build(tx: TxClient, tenant: TenantContext, row: RecordRow) {
    const businessId = tenant.businessId;
    const definition = this.definitionOf(row);
    const answers = (row.submissions[0]?.answers ?? {}) as Record<string, unknown>;
    const docs = await tx.document.findMany({
      where: { businessId, intakeId: row.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        fileName: true,
        contentType: true,
        intakeSlot: true,
        scanStatus: true,
        createdAt: true,
      },
    });
    const fields = definition ? intakeFields(definition) : [];
    const labelOf = new Map(fields.map((f) => [f.key, f.label]));

    // Submission Summary: the shown questions answered, and the shown required uploads.
    const counted = new Map<string, number>();
    for (const d of docs) {
      if (d.intakeSlot && COUNTED_UPLOAD_STATUSES.includes(d.scanStatus)) {
        counted.set(d.intakeSlot, (counted.get(d.intakeSlot) ?? 0) + 1);
      }
    }
    const shown = definition ? shownIntakeKeys(definition, answers).fields : new Set<string>();
    let total = 0;
    let answered = 0;
    let questionsDone = true;
    let documentsDone = true;
    for (const f of fields) {
      if (!shown.has(f.key) || f.type === 'info') continue;
      total++;
      const done =
        f.type === 'upload'
          ? (counted.get(f.key) ?? 0) > 0 ||
            (answers[f.key] as { notAvailable?: boolean } | undefined)?.notAvailable === true
          : !isEmpty(answers[f.key]);
      if (done) answered++;
      else if (f.required && f.type === 'upload') documentsDone = false;
      else if (f.required) questionsDone = false;
    }
    const submitted = SUBMITTED.includes(row.status);

    // History: the audit log of the intake, then what only the intake's own dates show.
    const logs = await tx.auditLog.findMany({
      where: { businessId, entityType: 'intake', entityId: row.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 300,
      select: { id: true, action: true, actorUserId: true, createdAt: true, metadata: true },
    });
    const names = await memberNames(
      tx,
      businessId,
      logs.map((l) => l.actorUserId),
    );
    const byOf = (userId: string | null) =>
      userId === null ? null : (names.get(userId) ?? 'Client');
    // R01: the provider's delivered and bounced events of each Resend and Remind.
    const emailEvents = await emailEventsOf(
      tx,
      businessId,
      logs.flatMap((l) =>
        l.action === 'intake.resent' || l.action === 'intake.reminded'
          ? (eventKeyOf(l.metadata) ?? [])
          : [],
      ),
    );
    const history: AssignedFormEvent[] = [];
    for (const l of logs) {
      const fieldsChanged = ((l.metadata as { fields?: unknown } | null)?.fields ?? []) as string[];
      let event = EVENTS[l.action];
      if (l.action === 'intake.viewed' && l.actorUserId && !names.has(l.actorUserId)) {
        event = { kind: 'OPENED', label: 'Opened by the recipient' };
      } else if (l.action === 'intake.reminder_skipped') {
        event = { kind: 'REMINDER', label: skippedLabel(l.metadata) };
      } else if (l.action === 'intake.office_notified') {
        event = { kind: 'SUBMITTED', label: officeNoticeLabel(l.metadata) };
      } else if (l.action === 'intake.resent' || l.action === 'intake.reminded') {
        const key = eventKeyOf(l.metadata);
        event = {
          ...event!,
          label: nudgeLabel(l.action, l.metadata, key ? emailEvents.get(key) : undefined),
        };
      } else if (l.action === 'intake.updated') {
        if (fieldsChanged.includes('assignedUserId')) {
          history.push({
            id: eventId(l.id, 'ASSIGNED', l.createdAt),
            at: l.createdAt.toISOString(),
            kind: 'ASSIGNED',
            label: 'Assignee changed',
            by: byOf(l.actorUserId),
          });
          if (!fieldsChanged.some((f) => f !== 'assignedUserId')) continue;
        }
        event = {
          kind: 'EXTENDED',
          label: fieldsChanged.includes('expiresOn') ? 'Expiration changed' : 'Due date changed',
        };
      }
      if (!event) continue;
      history.push({
        id: eventId(l.id, event.kind, l.createdAt),
        at: l.createdAt.toISOString(),
        kind: event.kind,
        label: event.label,
        by: byOf(l.actorUserId),
      });
    }
    const has = (kind: EventKind) => history.some((e) => e.kind === kind);
    const add = (kind: EventKind, label: string, at: Date | null | undefined) => {
      if (at && !has(kind)) {
        history.push({
          id: eventId(row.id, kind, at),
          at: at.toISOString(),
          kind,
          label,
          by: null,
        });
      }
    };
    add('SENT', 'Form sent', row.sentAt);
    add('SUBMITTED', 'Form submitted', row.submissions.find((s) => s.submittedAt)?.submittedAt);
    add('COMPLETED', 'Marked reviewed', row.completedAt);
    for (const d of docs) {
      history.push({
        id: eventId(d.id, 'UPLOADED', d.createdAt),
        at: d.createdAt.toISOString(),
        kind: 'UPLOADED',
        label: 'Document uploaded',
        by: null,
      });
    }
    // By time; events of the same moment keep the order they were written in (one change can be
    // an assignee and a date: ASSIGNED, then EXTENDED). Array.prototype.sort is stable.
    history.sort((a, b) => a.at.localeCompare(b.at));

    const record: AssignedFormRecord = {
      ...toRow(row),
      // Intake Review 2 23-g: the number Auto-generate submission ID gave it, as its Submission ID.
      submissionId: submissionIdOf(row.referenceNumber),
      submittedAt: iso(row.submissions.find((s) => s.submittedAt)?.submittedAt),
      completedAt: iso(row.completedAt),
      completedBy: row.completedBy
        ? { userId: row.completedBy.userId, name: row.completedBy.user.name }
        : null,
      progress: {
        percent: total === 0 ? (submitted ? 100 : 0) : Math.round((answered / total) * 100),
        allQuestionsAnswered: questionsDone,
        requiredDocumentsUploaded: documentsDone,
        submitted,
        readyForReview: row.status === 'SUBMITTED' || row.status === 'UNDER_REVIEW',
      },
      documents: docs.map((d) => ({
        id: d.id,
        fileName: d.fileName,
        contentType: d.contentType,
        slot: d.intakeSlot,
        questionLabel: d.intakeSlot ? (labelOf.get(d.intakeSlot) ?? null) : null,
        uploadedAt: d.createdAt.toISOString(),
        scanStatus: d.scanStatus,
      })),
      // 24b-i: the firm's notes on this form, newest first.
      notes: (
        await tx.intakeFormNote.findMany({
          where: { businessId, intakeId: row.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 200,
          select: noteSelect,
        })
      ).map(toFormNote),
      history: history.slice(-200),
      communications: history.filter((e) => COMMUNICATION.includes(e.kind)),
      revisionNote: row.correctionNote,
      formVersionId: row.formId,
      secureLink: secureLinkOf(row),
    };
    return record;
  }

  private load(tenant: TenantContext, userId: string, id: string): Promise<AssignedFormRecord> {
    return this.inFirm(tenant, async (tx) =>
      this.build(tx, tenant, await this.find(tx, tenant, userId, id)),
    );
  }

  /** GET /business/intakes/{id}/record. */
  async record(tenant: TenantContext, userId: string, id: string): Promise<AssignedFormRecord> {
    const record = await this.load(tenant, userId, id);
    await this.audit.log('intake.record_viewed', { type: 'intake', id });
    return record;
  }

  /**
   * POST /business/intakes/{id}/notes (Intake Review 2 24b-i): a staff note on the form, by any
   * member who can open it. Staff only: never shown to the client, never in an email; the audit
   * keeps that a note was added, never its text.
   */
  async addNote(
    tenant: TenantContext,
    userId: string,
    id: string,
    text: string,
  ): Promise<FormNote> {
    const note = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id);
      return tx.intakeFormNote.create({
        data: { businessId: tenant.businessId, intakeId: row.id, authorUserId: userId, body: text },
        select: noteSelect,
      });
    });
    await this.audit.log('intake.note_added', { type: 'intake', id }, { noteId: note.id });
    return toFormNote(note);
  }

  /** PATCH /business/intakes/{id}: assignee, due date, expiration (an expired form reopens). */
  async update(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof UpdateAssignedBody>,
  ): Promise<AssignedFormRecord> {
    const businessId = tenant.businessId;
    const fields = Object.keys(body)
      .filter((k) => (body as Record<string, unknown>)[k] !== undefined)
      .sort();
    const record = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id, true);
      if (row.status === 'ARCHIVED') throw invalidStatus();
      const datesChange =
        body.dueOn !== undefined || body.expiresOn !== undefined || body.expiresAt !== undefined;
      if (datesChange && row.status === 'COMPLETED') throw invalidStatus();
      const data: Prisma.IntakeUncheckedUpdateInput = {};
      if (body.assignedUserId !== undefined) {
        if (body.assignedUserId !== null) {
          const owner = row.engagement
            ? await tx.client.findFirst({
                where: { businessId, id: row.engagement.client.id },
                select: { assignedUserId: true },
              })
            : await tx.lead.findFirst({
                where: { businessId, id: row.leadId! },
                select: { assignedUserId: true },
              });
          await checkAssignee(tx, businessId, body.assignedUserId, {
            assignedUserId: owner?.assignedUserId ?? null,
          });
        }
        data.assignedUserId = body.assignedUserId;
      }
      const dueOn = body.dueOn === undefined ? day(row.dueOn) : body.dueOn;
      // EXPIRY-01: an exact time later than now, or a whole day (its end in the firm's zone).
      const timeZone = await firmTimeZone(tx, businessId);
      const chosen = chosenExpiry(body, timeZone);
      if (chosen !== undefined) {
        data.expiresAt = chosen;
        // A lead's link follows the form's expiration (intakes_access_token: never past it); a
        // client's (R2-19b/21) keeps its own lifetime, never past the form's new expiration.
        if (chosen && row.accessTokenHash) {
          const own = row.accessTokenExpiresAt;
          data.accessTokenExpiresAt =
            row.leadId || !own || own.getTime() > chosen.getTime() ? chosen : own;
        }
      }
      checkDue(dueOn, chosen === undefined ? row.expiresAt : chosen, timeZone);
      if (body.dueOn !== undefined) data.dueOn = body.dueOn ? toDay(body.dueOn) : null;
      // Extending an expired form opens it again where the recipient left it.
      if (row.status === 'EXPIRED' && chosen !== undefined) {
        const started = row.submissions[0]?.answers;
        data.status = started && Object.keys(started as object).length > 0 ? 'IN_PROGRESS' : 'SENT';
      }
      // The schedule: a later expiration (or none) gives the final reminder and the staff alert
      // their own time again, as an appointment's reschedule does its reminder.
      if (
        chosen !== undefined &&
        (chosen === null || !row.expiresAt || chosen.getTime() > row.expiresAt.getTime())
      ) {
        data.finalReminderSentAt = null;
        data.expiryAlertSentAt = null;
      }
      await tx.intake.update({ where: { id: row.id }, data });
      // In the transaction, so the history this answer shows has the change.
      await this.audit.logIn(tx, 'intake.updated', { type: 'intake', id }, { fields });
      return this.build(tx, tenant, await this.find(tx, tenant, userId, id));
    });
    return record;
  }

  /**
   * Resend (the same form, never a second one) or a reminder now. A lead's form gets a new secure
   * link by email (only its hash is kept, so the older link can't be sent again): it replaces the
   * older one.
   */
  private async nudge(
    tenant: TenantContext,
    userId: string,
    id: string,
    action: 'intake.resent' | 'intake.reminded',
    message?: ActionMessage,
  ): Promise<AssignedFormRecord> {
    const businessId = tenant.businessId;
    const { token, channel } = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id, true);
      if (!FILLABLE.includes(row.status)) throw invalidStatus();
      if (!row.engagement && !row.leadId) throw invalidStatus();
      if (message) await requireEmailTemplate(tx, businessId, message.templateId);
      const link = row.engagement ? null : newLeadLink(row.expiresAt);
      await tx.intake.update({
        where: { id: row.id },
        data: {
          lastActivityAt: new Date(),
          ...(link?.data ?? {}),
          // M05: the email is written from the form's own words when it goes (and on a retry).
          ...(message ? { messageSubject: message.subject, messageBody: message.text } : {}),
        },
      });
      if (message) {
        await recordTemplateUse(
          tx,
          {
            businessId,
            templateId: message.templateId,
            purpose: 'MESSAGE',
            entityType: 'intake',
            entityId: id,
            usedByUserId: userId,
          },
          this.audit,
        );
      }
      // 19b: a form that went by email is resent or reminded by email too.
      return { token: link?.token ?? null, channel: row.deliveryChannel };
    });
    // R01: this send's notices and their email rows, so History can find its delivered or
    // bounced event later (the key, never an address).
    const eventKey = `${action}:${randomUUID()}`;
    // 19b: what really happened, shown to the member and kept in History (a code, no address).
    const outcome: Pick<
      DeliveryOutcome,
      'status' | 'reason' | 'code' | 'acceptedAt' | 'providerRef'
    > = token
      ? (await this.sender.emailLink(businessId, id, token))
        ? { status: 'SENT', reason: null }
        : { status: 'FAILED', reason: LEAD_EMAIL_FAILED, code: 'LEAD_EMAIL_FAILED' }
      : await this.sender.deliver(
          businessId,
          id,
          userId,
          eventKey,
          // M05: chosen words are an email, also for a form that went to the portal only.
          goesByEmail(channel) || !!message,
        );
    await this.audit.log(
      action,
      { type: 'intake', id },
      {
        delivered: outcome.status !== 'FAILED' && outcome.status !== 'SKIPPED',
        status: outcome.status,
        ...(outcome.code ? { code: outcome.code } : {}),
        ...(message ? { templateId: message.templateId } : {}),
        ...(outcome.providerRef ? { providerRef: outcome.providerRef } : {}),
        ...(token ? {} : { eventKey }),
        // A form sent in the portal only: History says no email was part of it.
        ...(token || goesByEmail(channel) || message ? {} : { channel: 'PORTAL' }),
      },
    );
    const record = await this.load(tenant, userId, id);
    // R01: the channel this went by, and to whom (masked), as a send's answer says it.
    const byEmail = token !== null || goesByEmail(channel) || !!message;
    return {
      ...record,
      delivery: {
        status: outcome.status,
        reason: outcome.reason,
        channel: byEmail ? 'EMAIL' : 'PORTAL',
        to: byEmail ? maskEmail(record.recipient.email) : 'Client portal',
        acceptedAt: outcome.acceptedAt?.toISOString() ?? null,
        providerRef: outcome.providerRef ?? null,
      },
    };
  }

  /** POST /business/intakes/{id}/resend. */
  resend(tenant: TenantContext, userId: string, id: string): Promise<AssignedFormRecord> {
    return this.nudge(tenant, userId, id, 'intake.resent');
  }

  /** POST /business/intakes/{id}/remind: 409 INVALID_STATUS once submitted or completed. */
  remind(
    tenant: TenantContext,
    userId: string,
    id: string,
    message?: ActionMessage,
  ): Promise<AssignedFormRecord> {
    return this.nudge(tenant, userId, id, 'intake.reminded', message);
  }

  /**
   * POST /business/intakes/{id}/archive: hidden from the table; the record stays. A client's
   * secure link (R2-19b/21) ends with it: a restore never opens an older email's link again.
   */
  async archive(tenant: TenantContext, userId: string, id: string): Promise<AssignedFormRecord> {
    const changed = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id, true);
      if (row.status === 'ARCHIVED') return false;
      await tx.intake.update({ where: { id: row.id }, data: { status: 'ARCHIVED' } });
      await endClientLink(tx, tenant.businessId, row.id);
      return true;
    });
    if (changed) await this.audit.log('intake.archived', { type: 'intake', id });
    return this.load(tenant, userId, id);
  }

  /**
   * POST /business/intakes/{id}/secure-link/turn-off (Intake Forms Review 3, R2-19b/21): the
   * emailed no-login link of this form stops opening it at once (only its hash was kept, and it is
   * cleared; a browser that opened it is refused on its next step). The portal still opens a
   * client's form, and the next email (a resend or a reminder) carries a new link. Edit on Intake
   * Forms; a form without a link answers as it is. Kept in History.
   */
  async turnOffLink(
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<AssignedFormRecord> {
    const changed = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id, true);
      if (!row.accessTokenHash) return false;
      await tx.intake.update({
        where: { id: row.id },
        data: { accessTokenHash: null, accessTokenExpiresAt: null },
      });
      return true;
    });
    if (changed) await this.audit.log('intake.link_turned_off', { type: 'intake', id });
    return this.load(tenant, userId, id);
  }

  /**
   * POST /business/intakes/{id}/restore (Intake Forms Review 3, R2-24c "Archived intake library
   * and Restore"): the same record back, never a copy, with its ID, answers, files and history.
   * Its status is the one its own facts give: Completed once completed, Needs Correction while a
   * correction note is open, Submitted once a version was submitted, Expired past its expiry,
   * In Progress once answered, else Sent. Archiving and restoring are both in its history.
   */
  async restore(tenant: TenantContext, userId: string, id: string): Promise<AssignedFormRecord> {
    const restored = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id, true);
      if (row.status !== 'ARCHIVED') return null;
      const facts = await tx.intake.findUniqueOrThrow({
        where: { id: row.id },
        select: {
          completedAt: true,
          correctionNote: true,
          expiresAt: true,
          submissions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { submittedAt: true, answers: true },
          },
        },
      });
      const last = facts.submissions[0];
      const answered =
        !!last?.answers &&
        typeof last.answers === 'object' &&
        Object.keys(last.answers as object).length > 0;
      const status: IntakeStatus = facts.completedAt
        ? 'COMPLETED'
        : facts.correctionNote
          ? 'NEEDS_CORRECTION'
          : last?.submittedAt
            ? 'SUBMITTED'
            : facts.expiresAt && facts.expiresAt.getTime() <= Date.now()
              ? 'EXPIRED'
              : answered
                ? 'IN_PROGRESS'
                : 'SENT';
      await tx.intake.update({ where: { id: row.id }, data: { status } });
      return status;
    });
    if (restored)
      await this.audit.log('intake.restored', { type: 'intake', id }, { status: restored });
    return this.load(tenant, userId, id);
  }

  /**
   * GET /business/intakes/{id}/pdf: the answers as a PDF (SSN and EIN as their last four), kept
   * under the firm's reports prefix and reached by a 5-minute link.
   */
  async pdf(tenant: TenantContext, userId: string, id: string): Promise<FormFileLink> {
    const businessId = tenant.businessId;
    const input = await this.inFirm(tenant, async (tx) => {
      const row = await this.find(tx, tenant, userId, id);
      const definition = this.definitionOf(row);
      if (!definition) throw invalid('This form cannot be exported');
      const stored = (row.submissions[0]?.answers ?? {}) as Record<string, unknown>;
      const files = await tx.document.findMany({
        where: { businessId, intakeId: row.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { fileName: true, intakeSlot: true },
      });
      const r = toRow(row);
      return {
        definition,
        answers: await maskStoredNumbers(definition, stored),
        files,
        header: {
          title: row.form.title,
          recipient: r.recipient.name,
          status: row.status,
          sentAt: r.sentAt,
          submittedAt: iso(row.submissions.find((s) => s.submittedAt)?.submittedAt),
        },
      };
    });
    const bytes = await renderIntakePdf(input);
    const key = `tenant/${businessId}/reports/intake-${randomUUID()}.pdf`;
    const name =
      input.header.title
        .replace(/[^A-Za-z0-9 _-]+/g, '')
        .trim()
        .slice(0, 60) || 'intake-form';
    let url: string;
    try {
      await this.files.put(key, bytes, 'application/pdf');
      // Intake Forms Review 3 (R2-USABILITY-04): shown in the tab Export PDF opens; as an
      // attachment the tab only downloaded the file and stayed blank.
      url = await this.files.presignDownload({
        key,
        fileName: `${name}.pdf`,
        contentType: 'application/pdf',
        disposition: 'inline',
      });
    } catch {
      throw new HttpException(
        {
          code: 'FILE_STORE_UNAVAILABLE',
          message: 'The file could not be saved. Try again shortly.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    await this.audit.log('intake.pdf_exported', { type: 'intake', id });
    return { url, expiresAt: new Date(Date.now() + 300_000).toISOString() };
  }
}
