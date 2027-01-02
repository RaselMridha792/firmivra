import type { TxClient } from '@firmivra/db';
import { PROVIDERS } from '../integrations/catalog.js';
import type { FieldValue } from './logic.js';
import type { Candidate, Scope } from './matching.js';

// AU-F08 to F18 (Octavia's Oct 28 review): events that are a change the source module already
// records in its own audit log (a status changed, a form submitted, a lead converted). Each audit
// row is one occurrence, so a rule runs once for it; nothing is inferred from a record's current
// state. The record, its client and its label come from the module's own table, in the firm's
// scope (the audit log's own policy keeps another firm's rows out).

type Meta = Record<string, unknown>;
type Resolved = { clientId: string | null; label: string; fields: Record<string, FieldValue> };
type Resolver = (tx: TxClient, businessId: string, ids: string[]) => Promise<Map<string, Resolved>>;

export interface AuditEvent {
  /** The source module's audit actions that are this event. */
  actions: readonly string[];
  /** The record the audit row is about (its entity type). */
  entity: string;
  /**
   * How the record's client is found: from the module's own table (`RESOLVERS`), or (`meta`) from
   * the client id the module wrote on the row, for records that belong to one client's service
   * (a bookkeeping period, a payroll run).
   */
  via?: 'meta';
  /** The record kind runs show, when it isn't the entity type. */
  recordKind?: string;
  /** Only the rows whose metadata says so (a client update that changed the assignment). */
  when?: (meta: Meta) => boolean;
  /** What a condition can test from the row itself (a status change's old and new status). */
  fieldsOf?: (meta: Meta) => Record<string, FieldValue>;
  /**
   * Automations Review 3 R17: the row is about a part of the record the event is about (a
   * request's item, for the request). Its id is the one the module wrote on the row under `key`,
   * and with `once` the event happens at most once for that record, whatever rows come later.
   */
  parent?: { entity: string; key: string; once?: boolean };
}

/** A status change the module records with `from` and `to`. */
const statusMove = (meta: Meta): Record<string, FieldValue> => ({
  newStatus: typeof meta['to'] === 'string' ? meta['to'] : null,
  previousStatus: typeof meta['from'] === 'string' ? meta['from'] : null,
});

/** Each client's account type (Individual or Business), for the records that only keep its id. */
export async function clientTypes(
  tx: TxClient,
  businessId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const rows = await tx.client.findMany({
    where: { businessId, id: { in: [...new Set(ids)] } },
    select: { id: true, accountType: true },
  });
  return new Map(rows.map((c) => [c.id, c.accountType]));
}

/** A provider's name as Integrations shows it ("QuickBooks Online"), or its code. */
export const providerName = (code: string) =>
  PROVIDERS.find((p) => p.provider === code)?.name ?? code;

/** A list of ids the module wrote on the row (none when an older row has no list). */
const idList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const changed = (field: string) => (meta: Meta) =>
  Array.isArray(meta['fields']) && (meta['fields'] as unknown[]).includes(field);

const RESOLVERS = {
  client: (async (tx, businessId, ids) => {
    const rows = await tx.client.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        displayName: true,
        accountType: true,
        status: true,
        assignedUserId: true,
        tags: { select: { tagId: true } },
      },
    });
    return new Map(
      rows.map((c) => [
        c.id,
        {
          clientId: c.id,
          label: c.displayName,
          fields: {
            clientType: c.accountType,
            status: c.status,
            tags: c.tags.map((t) => t.tagId),
            assignedUserId: c.assignedUserId,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  lead: (async (tx, businessId, ids) => {
    const rows = await tx.lead.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        status: true,
        source: true,
        clientId: true,
        assignedUserId: true,
        tags: { select: { tagId: true } },
      },
    });
    return new Map(
      rows.map((l) => [
        l.id,
        {
          clientId: l.clientId,
          label: `${l.firstName} ${l.lastName}`.trim(),
          fields: {
            stage: l.status,
            source: l.source,
            tags: l.tags.map((t) => t.tagId),
            assignedUserId: l.assignedUserId,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  intake: (async (tx, businessId, ids) => {
    const rows = await tx.intake.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        status: true,
        form: { select: { title: true } },
        engagement: {
          select: {
            clientId: true,
            client: { select: { accountType: true } },
            service: { select: { kind: true } },
          },
        },
      },
    });
    return new Map(
      rows.map((i) => [
        i.id,
        {
          clientId: i.engagement?.clientId ?? null,
          label: i.form.title,
          fields: {
            clientType: i.engagement?.client.accountType ?? null,
            status: i.status,
            serviceKind: i.engagement?.service?.kind ?? null,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  tax_return: (async (tx, businessId, ids) => {
    const rows = await tx.taxReturn.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        clientId: true,
        taxYear: true,
        formType: true,
        workflowStatus: true,
        client: { select: { accountType: true } },
      },
    });
    return new Map(
      rows.map((r) => [
        r.id,
        {
          clientId: r.clientId,
          label: `${r.formType ?? 'Tax return'} ${r.taxYear}`,
          fields: {
            clientType: r.client.accountType,
            workflowStatus: r.workflowStatus,
            taxYear: r.taxYear,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  tax_plan: (async (tx, businessId, ids) => {
    const rows = await tx.taxPlan.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        clientId: true,
        name: true,
        planYear: true,
        status: true,
        client: { select: { accountType: true } },
      },
    });
    return new Map(
      rows.map((p) => [
        p.id,
        {
          clientId: p.clientId,
          label: p.name,
          fields: { clientType: p.client.accountType, status: p.status, planYear: p.planYear },
        },
      ]),
    );
  }) satisfies Resolver,
  advisory_plan: (async (tx, businessId, ids) => {
    const rows = await tx.advisoryPlan.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        name: true,
        status: true,
        advisoryClient: { select: { clientId: true, client: { select: { accountType: true } } } },
      },
    });
    return new Map(
      rows.map((p) => [
        p.id,
        {
          clientId: p.advisoryClient.clientId,
          label: p.name,
          fields: { clientType: p.advisoryClient.client.accountType, status: p.status },
        },
      ]),
    );
  }) satisfies Resolver,
  advisory_client: (async (tx, businessId, ids) => {
    const rows = await tx.advisoryClient.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        clientId: true,
        client: { select: { displayName: true, accountType: true } },
      },
    });
    return new Map(
      rows.map((a) => [
        a.id,
        {
          clientId: a.clientId,
          label: a.client.displayName,
          fields: { clientType: a.client.accountType },
        },
      ]),
    );
  }) satisfies Resolver,
  document: (async (tx, businessId, ids) => {
    const rows = await tx.document.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, fileName: true, clientId: true },
    });
    const types = await clientTypes(
      tx,
      businessId,
      rows.map((d) => d.clientId),
    );
    return new Map(
      rows.map((d) => [
        d.id,
        {
          clientId: d.clientId,
          label: d.fileName,
          fields: { clientType: types.get(d.clientId) ?? null },
        },
      ]),
    );
  }) satisfies Resolver,
  document_request_packet: (async (tx, businessId, ids) => {
    const rows = await tx.documentRequestPacket.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        title: true,
        clientId: true,
        engagement: { select: { service: { select: { kind: true } } } },
      },
    });
    const types = await clientTypes(
      tx,
      businessId,
      rows.map((p) => p.clientId),
    );
    return new Map(
      rows.map((p) => [
        p.id,
        {
          clientId: p.clientId,
          label: p.title,
          fields: {
            clientType: types.get(p.clientId) ?? null,
            serviceKind: p.engagement?.service?.kind ?? null,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  // AU-F19, F20, F18: the firm's own records, with no client.
  membership: (async (tx, businessId, ids) => {
    const rows = await tx.membership.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, role: true, user: { select: { name: true } } },
    });
    return new Map(
      rows.map((m) => [m.id, { clientId: null, label: m.user.name, fields: { role: m.role } }]),
    );
  }) satisfies Resolver,
  team: (async (tx, businessId, ids) => {
    const rows = await tx.team.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((t) => [t.id, { clientId: null, label: t.name, fields: {} }]));
  }) satisfies Resolver,
  integration_connection: (async (tx, businessId, ids) => {
    const rows = await tx.integrationConnection.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, provider: true },
    });
    return new Map(
      rows.map((c) => [
        c.id,
        { clientId: null, label: providerName(c.provider), fields: { provider: c.provider } },
      ]),
    );
  }) satisfies Resolver,
  communication: (async (tx, businessId, ids) => {
    const rows = await tx.communication.findMany({
      where: { businessId, id: { in: ids } },
      select: { id: true, name: true, channel: true },
    });
    return new Map(
      rows.map((c) => [c.id, { clientId: null, label: c.name, fields: { channel: c.channel } }]),
    );
  }) satisfies Resolver,
  // Automations Review 3 R14: a client's appointment (a lead's own one is not a client's record).
  appointment: (async (tx, businessId, ids) => {
    const rows = await tx.appointment.findMany({
      where: { businessId, id: { in: ids }, clientId: { not: null } },
      select: {
        id: true,
        clientId: true,
        locationKind: true,
        typeId: true,
        confirmedAt: true,
        service: { select: { kind: true } },
        client: { select: { accountType: true } },
      },
    });
    return new Map(
      rows.map((a) => [
        a.id,
        {
          clientId: a.clientId,
          label: 'Appointment',
          fields: {
            clientType: a.client?.accountType ?? null,
            locationKind: a.locationKind,
            appointmentTypeId: a.typeId,
            confirmation: a.confirmedAt ? 'CONFIRMED' : 'PENDING',
            serviceKind: a.service?.kind ?? null,
          },
        },
      ]),
    );
  }) satisfies Resolver,
  // Automations Review 3 R15: an invoice, with what is still owed now (online and offline).
  invoice: (async (tx, businessId, ids) => {
    const rows = await tx.invoice.findMany({
      where: { businessId, id: { in: ids } },
      select: {
        id: true,
        number: true,
        clientId: true,
        totalCents: true,
        dueOn: true,
        client: { select: { accountType: true } },
      },
    });
    const paid = new Map(
      rows.length === 0
        ? []
        : (
            await tx.$queryRaw<{ id: string; paid: bigint | number }[]>`
              SELECT id::text AS id, app_invoice_paid_cents(id) AS paid FROM invoices
              WHERE business_id = ${businessId}::uuid AND id = ANY(${rows.map((i) => i.id)}::uuid[])`
          ).map((p) => [p.id, Number(p.paid)]),
    );
    return new Map(
      rows.map((i) => {
        const paidCents = paid.get(i.id) ?? 0;
        return [
          i.id,
          {
            clientId: i.clientId,
            label: i.number,
            fields: {
              clientType: i.client.accountType,
              totalCents: i.totalCents,
              balanceCents: Math.max(i.totalCents - paidCents, 0),
              dueOn: i.dueOn ? i.dueOn.toISOString().slice(0, 10) : null,
            },
          },
        ];
      }),
    );
  }) satisfies Resolver,
  // Automations Review 3 R18: a client's task (a lead's own task is not a client's record).
  task: (async (tx, businessId, ids) => {
    const rows = await tx.task.findMany({
      where: { businessId, id: { in: ids }, clientId: { not: null } },
      select: {
        id: true,
        title: true,
        clientId: true,
        priority: true,
        progress: true,
        assignedUserId: true,
        dueOn: true,
        client: { select: { accountType: true } },
      },
    });
    return new Map(
      rows.map((t) => [
        t.id,
        {
          clientId: t.clientId,
          label: t.title,
          fields: {
            clientType: t.client?.accountType ?? null,
            priority: t.priority,
            taskProgress: t.progress,
            taskAssignedUserId: t.assignedUserId,
            dueOn: t.dueOn ? t.dueOn.toISOString().slice(0, 10) : null,
          },
        },
      ]),
    );
  }) satisfies Resolver,
};

/** The audit-sourced events, by event code. */
export const AUDIT_EVENTS: Record<string, AuditEvent> = {
  // Automations Review 3 R14: Appointments' own history rows (history.ts), one per change.
  'appointment.booked': { actions: ['appointment.booked'], entity: 'appointment' },
  'appointment.rescheduled': { actions: ['appointment.rescheduled'], entity: 'appointment' },
  'appointment.canceled': { actions: ['appointment.cancelled'], entity: 'appointment' },
  'appointment.no_show': { actions: ['appointment.no_show'], entity: 'appointment' },
  // Automations Review 3 R15: an offline payment that left a balance (an online payment is
  // always the whole balance), the invoice paid in full (online or offline), and a cancel.
  'invoice.partially_paid': {
    actions: ['invoice.offline_payment_recorded'],
    entity: 'invoice',
    when: (meta) => {
      const balance = meta['balanceCents'];
      return typeof balance === 'number' && balance > 0;
    },
    // This payment's amount; Balance due is what is still owed when the rule checks (so a later
    // step's condition sees a payment made since).
    fieldsOf: (meta) => ({
      paymentCents: typeof meta['amountCents'] === 'number' ? meta['amountCents'] : null,
    }),
  },
  'invoice.paid_in_full': { actions: ['invoice.paid'], entity: 'invoice' },
  'invoice.canceled': { actions: ['invoice.canceled'], entity: 'invoice' },
  // Automations Review 3 R18: a task given an assignee when made, or a new one on an edit (a bulk
  // Reassign edits each task, so each writes its own row), and a task completed.
  'task.assigned': {
    actions: ['task.created', 'task.updated'],
    entity: 'task',
    when: (meta) =>
      typeof meta['assignedUserId'] === 'string' &&
      ('engagementId' in meta || changed('assignedUserId')(meta)),
    fieldsOf: (meta) => ({
      taskAssignedUserId:
        typeof meta['assignedUserId'] === 'string' ? meta['assignedUserId'] : null,
    }),
  },
  'task.completed': {
    actions: ['task.completed', 'task.updated'],
    entity: 'task',
    when: (meta) => meta['to'] === 'DONE' || (meta['status'] === 'DONE' && changed('status')(meta)),
  },
  // Clients (AU-F08)
  'client.assignment_changed': {
    actions: ['client.updated'],
    entity: 'client',
    when: changed('assignedUserId'),
  },
  // Update client status (AU-F27) writes it; the entry names the previous and the new status.
  'client.status_changed': {
    actions: ['client.updated'],
    entity: 'client',
    when: changed('status'),
    fieldsOf: statusMove,
  },
  // Automations Review 3 R01: the tags this change added or removed, from its own row.
  'client.tags_changed': {
    actions: ['client.tags_set'],
    entity: 'client',
    fieldsOf: (meta) => ({
      tagsAdded: idList(meta['addedTagIds']),
      tagsRemoved: idList(meta['removedTagIds']),
    }),
  },
  // Automations Review Two R01: the profile page, Edit Client (name, email, phone) and the
  // client's own portal edits; a client update that only moved the assignment or the status is
  // those events', not this one.
  'client.profile_changed': {
    actions: ['client.profile_updated', 'client.updated', 'portal.profile_updated'],
    entity: 'client',
    when: (meta) =>
      Array.isArray(meta['fields']) &&
      (meta['fields'] as unknown[]).some((f) => f !== 'assignedUserId' && f !== 'status'),
  },
  'client.custom_field_changed': {
    actions: ['client.custom_field_changed'],
    entity: 'client',
    when: (meta) => typeof meta['fieldKey'] === 'string',
    fieldsOf: (meta) => ({
      customFieldKey: typeof meta['fieldKey'] === 'string' ? meta['fieldKey'] : null,
    }),
  },
  'client.archived': { actions: ['client.archived'], entity: 'client' },
  'client.reactivated': { actions: ['client.restored'], entity: 'client' },
  // Automations Review 3 R16 (onboarding): a portal sign-up approved, by the firm or by its
  // policy at once. The row is the portal account's; the event is about its client.
  'client.portal_approved': {
    actions: ['client_account.approved'],
    entity: 'client_account',
    parent: { entity: 'client', key: 'clientId' },
  },
  // Leads (AU-F09)
  'lead.created': { actions: ['lead.created', 'begin_online.submitted'], entity: 'lead' },
  // A lead's stage is its status; a bulk change writes one row per lead.
  'lead.stage_changed': {
    actions: ['lead.updated', 'lead.bulk_stage'],
    entity: 'lead',
    when: changed('status'),
  },
  'lead.assignment_changed': {
    actions: ['lead.updated', 'lead.bulk_assign'],
    entity: 'lead',
    when: changed('assignedUserId'),
  },
  'lead.converted': { actions: ['lead.converted'], entity: 'lead' },
  'lead.disqualified': { actions: ['lead.declined'], entity: 'lead' },
  // Intake Forms (AU-F10): a first submission and a later version are distinct events.
  'intake.sent': { actions: ['intake.sent'], entity: 'intake' },
  'intake.submitted': {
    actions: ['intake.submitted'],
    entity: 'intake',
    when: (m) => typeof m['version'] !== 'number' || m['version'] <= 1,
  },
  'intake.resubmitted': {
    actions: ['intake.submitted'],
    entity: 'intake',
    when: (m) => typeof m['version'] === 'number' && m['version'] > 1,
  },
  'intake.returned': { actions: ['intake.correction_requested'], entity: 'intake' },
  // Accept completes a lead's form too, and writes its own row.
  'intake.approved': { actions: ['intake.completed', 'intake.accepted'], entity: 'intake' },
  // Automations Review 3 R16 (onboarding): the agreement on an intake form signed. The row is
  // the signed version's; the event is about its form (and so its client and service).
  'intake.agreement_signed': {
    actions: ['intake.signed'],
    entity: 'intake_submission',
    parent: { entity: 'intake', key: 'intakeId' },
  },
  // Documents (AU-F11)
  'document.requested': {
    actions: ['document_request_packet.sent'],
    entity: 'document_request_packet',
  },
  'document.uploaded': { actions: ['document.uploaded'], entity: 'document' },
  'document.approved': {
    actions: ['document.reviewed'],
    entity: 'document',
    when: (m) => m['action'] === 'VERIFY' || m['action'] === 'COMPLETE',
  },
  'document.returned': {
    actions: ['document.reviewed'],
    entity: 'document',
    when: (m) => m['action'] === 'REQUEST_REPLACEMENT',
  },
  'document.request_completed': {
    actions: ['document_request_packet.completed'],
    entity: 'document_request_packet',
  },
  // Automations Review 3 R17: the upload that made a request's last required item received,
  // once per request (a replacement later, with everything still in, never runs it again).
  'document.all_received': {
    actions: ['document_request.submitted'],
    entity: 'document_request',
    when: (m) => m['packetReceived'] === true,
    parent: { entity: 'document_request_packet', key: 'packetId', once: true },
  },
  'document.archived': { actions: ['document.archived'], entity: 'document' },
  'document.restored': { actions: ['document.restored'], entity: 'document' },
  // Tax Returns (AU-F12): Ready for Review, Signature, Transmitted, Accepted and Rejected are
  // workflow statuses, so one event with the new and previous status covers them.
  'tax_return.created': { actions: ['tax_return.created'], entity: 'tax_return' },
  'tax_return.status_changed': {
    actions: ['tax_return.status_changed'],
    entity: 'tax_return',
    fieldsOf: statusMove,
  },
  'tax_return.amended': { actions: ['tax_return.amended'], entity: 'tax_return' },
  'tax_return.archived': { actions: ['tax_return.archived'], entity: 'tax_return' },
  'tax_return.reopened': { actions: ['tax_return.restored'], entity: 'tax_return' },
  // Tax Planning (AU-F13)
  'tax_plan.created': { actions: ['tax_plan.created'], entity: 'tax_plan' },
  // Each step of a plan's workflow writes its own row; it counts when it moved the status.
  'tax_plan.status_changed': {
    actions: [
      'tax_plan.status_changed',
      'tax_plan.review_requested',
      'tax_plan.finalized',
      'tax_plan.sent',
      'tax_plan.approval_recorded',
      'tax_plan.reopened',
      'tax_plan.revised',
      'tax_plan.client_request',
      'tax_plan.client_request_recorded',
      'tax_plan.information_provided',
    ],
    entity: 'tax_plan',
    when: (m) => typeof m['to'] === 'string' && m['to'] !== m['from'],
    fieldsOf: statusMove,
  },
  'tax_plan.finalized': { actions: ['tax_plan.finalized'], entity: 'tax_plan' },
  'tax_plan.shared': { actions: ['tax_plan.sent'], entity: 'tax_plan' },
  'tax_plan.archived': { actions: ['tax_plan.archived'], entity: 'tax_plan' },
  // Business Advisory (AU-F14)
  'advisory.engagement_created': { actions: ['advisory_client.added'], entity: 'advisory_client' },
  'advisory.engagement_archived': {
    actions: ['advisory_client.archived'],
    entity: 'advisory_client',
  },
  'advisory_plan.created': { actions: ['advisory_plan.created'], entity: 'advisory_plan' },
  'advisory_plan.status_changed': {
    actions: ['advisory_plan.status_changed'],
    entity: 'advisory_plan',
    fieldsOf: statusMove,
  },
  'advisory_plan.finalized': { actions: ['advisory_plan.finalized'], entity: 'advisory_plan' },
  'advisory_plan.shared': { actions: ['advisory_plan.sent'], entity: 'advisory_plan' },
  // Bookkeeping (AU-F16): the client's bookkeeping service and its periods, reconciliations,
  // reports and accounting connection.
  'bookkeeping.enrolled': {
    actions: ['bookkeeping.client.added'],
    entity: 'bookkeeping_client',
    via: 'meta',
  },
  'bookkeeping.status_changed': {
    actions: ['bookkeeping.client.status_changed'],
    entity: 'bookkeeping_client',
    via: 'meta',
    fieldsOf: statusMove,
  },
  'bookkeeping.assignment_changed': {
    actions: ['bookkeeping.client.assigned'],
    entity: 'bookkeeping_client',
    via: 'meta',
  },
  'bookkeeping.period_opened': {
    actions: ['bookkeeping.period.created'],
    entity: 'bookkeeping_period',
    via: 'meta',
  },
  'bookkeeping.reconciliation_started': {
    actions: ['bookkeeping.reconciliation.created'],
    entity: 'bookkeeping_reconciliation',
    via: 'meta',
  },
  'bookkeeping.report_ready': {
    actions: ['bookkeeping.report.added'],
    entity: 'bookkeeping_report',
    via: 'meta',
  },
  'bookkeeping.connection_disconnected': {
    actions: ['bookkeeping.connection.disconnected'],
    entity: 'bookkeeping_connection',
    via: 'meta',
  },
  // Payroll (AU-F17): recording a run's step never starts or submits a payroll run.
  'payroll.enrolled': { actions: ['payroll.client.added'], entity: 'payroll_client', via: 'meta' },
  'payroll.status_changed': {
    actions: ['payroll.client.status_changed'],
    entity: 'payroll_client',
    via: 'meta',
    fieldsOf: statusMove,
  },
  'payroll.run_created': { actions: ['payroll.run.created'], entity: 'payroll_run', via: 'meta' },
  'payroll.run_ready': {
    actions: ['payroll.run.marked_ready'],
    entity: 'payroll_run',
    via: 'meta',
  },
  'payroll.run_approved': { actions: ['payroll.run.approved'], entity: 'payroll_run', via: 'meta' },
  'payroll.run_returned': { actions: ['payroll.run.reopened'], entity: 'payroll_run', via: 'meta' },
  'payroll.run_submitted': {
    actions: ['payroll.run.submitted'],
    entity: 'payroll_run',
    via: 'meta',
  },
  'payroll.run_completed': {
    actions: ['payroll.run.completed'],
    entity: 'payroll_run',
    via: 'meta',
  },
  'payroll.report_ready': {
    actions: ['payroll.report.added'],
    entity: 'payroll_report',
    via: 'meta',
  },
  // Communications (AU-F18), the client's own: an unsubscribe or a spam report is a consent
  // change. Firm-wide sends are below, with the firm's other events that have no client.
  'communication.consent_changed': {
    actions: ['communication_consent.set'],
    entity: 'client',
    fieldsOf: (m) => ({
      channel: typeof m['channel'] === 'string' ? m['channel'] : null,
      consentStatus: typeof m['status'] === 'string' ? m['status'] : null,
    }),
  },
  // Staff Management (AU-F19): the Team and Staff modules' own entries. A trigger only tells:
  // it never grants or changes anyone's rights.
  'staff.invited': { actions: ['membership.invited'], entity: 'membership' },
  'staff.invitation_accepted': { actions: ['membership.activated'], entity: 'membership' },
  'staff.role_changed': {
    actions: ['membership.role_changed'],
    entity: 'membership',
    fieldsOf: (m) => ({
      newRole: typeof m['to'] === 'string' ? m['to'] : null,
      previousRole: typeof m['from'] === 'string' ? m['from'] : null,
    }),
  },
  'staff.permissions_changed': {
    actions: ['staff.permissions_saved', 'staff.permissions_overridden'],
    entity: 'membership',
  },
  'staff.team_changed': { actions: ['team.members_set'], entity: 'team' },
  'staff.deactivated': { actions: ['membership.deactivated'], entity: 'membership' },
  'staff.reactivated': { actions: ['staff.reactivated'], entity: 'membership' },
  // Integrations (AU-F20): the firm's own connect, reconnect and disconnect. Syncs are in
  // matching.ts (the sync runs themselves).
  'integration.connected': { actions: ['integration.connected'], entity: 'integration_connection' },
  'integration.reconnected': {
    actions: ['integration.reconnected'],
    entity: 'integration_connection',
  },
  'integration.disconnected': {
    actions: ['integration.disconnected'],
    entity: 'integration_connection',
  },
  // Communications (AU-F18), firm-wide: the Communications module's own entries. No opens or
  // clicks (the review says not to add them).
  'communication.draft_created': { actions: ['communication.created'], entity: 'communication' },
  'communication.scheduled': { actions: ['communication.scheduled'], entity: 'communication' },
  'communication.sent': { actions: ['communication.sent'], entity: 'communication' },
  'communication.delivered': { actions: ['communication.finished'], entity: 'communication' },
  'communication.failed': {
    actions: ['communication.failed', 'communication.schedule_failed'],
    entity: 'communication',
  },
  'communication.announcement_expired': {
    actions: ['communication.expired'],
    entity: 'communication',
  },
};

const PAGE_SIZE = 500;
/** Keep a busy firm's audit scan bounded even when it has no previously handled page to stop on. */
const MAX_SCAN_ROWS = 2_000;

const ROW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An occurrence that is a row's id (an older run may hold another kind of key: not looked up). */
export const rowId = (occurrence: string | undefined): string | undefined =>
  occurrence && ROW_ID.test(occurrence) ? occurrence : undefined;

/** The occurrences of an audit-sourced event since the rule's version began. */
export async function loadAuditEvent(
  tx: TxClient,
  spec: AuditEvent,
  s: Scope,
): Promise<Candidate[]> {
  // Read newest-first so recent events are visible even if an older page is busy. Existing runs
  // stop the scan once it reaches history already handled; a hard cap bounds a first/backlogged
  // scan. Keep resolver batches small, then restore event order before returning candidates.
  let remaining = Math.min(s.limit ?? MAX_SCAN_ROWS, MAX_SCAN_ROWS);
  let cursor: { createdAt: Date; id: string } | undefined;
  // R32: one run's own row; with `once` the occurrence is the record, not a row.
  const own = spec.parent?.once ? undefined : rowId(s.occurrence);
  const selected: { id: string; entityId: string | null; metadata: unknown; createdAt: Date }[] =
    [];
  while (remaining > 0) {
    const take = Math.min(PAGE_SIZE, remaining);
    const page = await tx.auditLog.findMany({
      where: {
        businessId: s.businessId,
        action: { in: [...spec.actions] },
        entityType: spec.entity,
        entityId: s.recordId && !spec.parent ? s.recordId : { not: null },
        ...(s.recordId && spec.parent
          ? { metadata: { path: [spec.parent.key], equals: s.recordId } }
          : {}),
        ...(own ? { id: own } : {}),
        createdAt: { gte: s.since, lte: s.now },
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      select: { id: true, entityId: true, metadata: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
    selected.push(...page);
    if (
      s.stopAuditPageIfHandled &&
      (await s.stopAuditPageIfHandled(await resolveAuditRows(tx, spec, s, page)))
    )
      break;
    if (page.length < take) break;
    const last = page.at(-1);
    if (!last || page.length === 0) break;
    cursor = { createdAt: last.createdAt, id: last.id };
    remaining -= page.length;
  }
  return resolveAuditRows(tx, spec, s, selected.reverse());
}

async function resolveAuditRows(
  tx: TxClient,
  spec: AuditEvent,
  s: Scope,
  rows: { id: string; entityId: string | null; metadata: unknown; createdAt: Date }[],
): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const parent = spec.parent;
  const entity = parent?.entity ?? spec.entity;
  const resolve = RESOLVERS[entity as keyof typeof RESOLVERS];
  for (let offset = 0; offset < rows.length; offset += PAGE_SIZE) {
    const page = rows.slice(offset, offset + PAGE_SIZE);
    const hits = page.filter((r) => !spec.when || spec.when(metaOf(r.metadata)));
    if (hits.length > 0 && spec.via === 'meta') {
      out.push(...(await byMetaClient(tx, spec, s, hits)));
    } else if (hits.length > 0 && resolve) {
      // R17: the record is a row's parent (an item for its request), when the event says so.
      const idOf = (r: (typeof hits)[number]) => {
        if (!parent) return r.entityId!;
        const id = metaOf(r.metadata)[parent.key];
        return typeof id === 'string' ? id : null;
      };
      const ids = [...new Set(hits.flatMap((r) => idOf(r) ?? []))].filter(
        (id) => !parent || !s.recordId || id === s.recordId,
      );
      const records = await resolve(tx, s.businessId, ids);
      out.push(
        ...hits.flatMap((r) => {
          const id = idOf(r);
          const record = id ? records.get(id) : undefined;
          if (!id || !record) return [];
          // `once`: oldest row wins across pages; later rows never create another occurrence.
          if (parent?.once) {
            if (seen.has(id)) return [];
            seen.add(id);
          }
          return [
            {
              recordKind: entity === 'document_request_packet' ? 'document_request' : entity,
              recordId: id,
              clientId: record.clientId,
              label: record.label,
              at: r.createdAt,
              occurrence: parent?.once ? id : r.id,
              fields: { ...record.fields, ...(spec.fieldsOf?.(metaOf(r.metadata)) ?? {}) },
            },
          ];
        }),
      );
    }
  }
  return out;
}

/** A record of one client's service: its client is the id the module wrote on the row. */
async function byMetaClient(
  tx: TxClient,
  spec: AuditEvent,
  s: Scope,
  hits: { id: string; entityId: string | null; metadata: unknown; createdAt: Date }[],
): Promise<Candidate[]> {
  const clientOf = (meta: Meta) => (typeof meta['clientId'] === 'string' ? meta['clientId'] : null);
  const ids = hits.flatMap((r) => clientOf(metaOf(r.metadata)) ?? []);
  const clients = new Map(
    (
      await tx.client.findMany({
        where: { businessId: s.businessId, id: { in: [...new Set(ids)] } },
        select: { id: true, displayName: true, accountType: true },
      })
    ).map((c) => [c.id, c]),
  );
  return hits.flatMap((r) => {
    const meta = metaOf(r.metadata);
    const client = clients.get(clientOf(meta) ?? '');
    if (!client) return [];
    return [
      {
        recordKind: spec.recordKind ?? spec.entity,
        recordId: r.entityId!,
        clientId: client.id,
        label: client.displayName,
        at: r.createdAt,
        occurrence: r.id,
        fields: { clientType: client.accountType, ...(spec.fieldsOf?.(meta) ?? {}) },
      },
    ];
  });
}

const metaOf = (value: unknown): Meta =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Meta) : {};
