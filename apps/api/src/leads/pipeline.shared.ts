import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  idleDaysSince,
  LEAD_STATUS_LABELS,
  leadScoreActivitySince,
  type LeadActivity,
  type LeadAppointment,
  type LeadFollowUp,
  type LeadPipelineStatus,
  type LeadProfile,
  type LeadTask,
  type LeadRow,
  type LeadScore,
  type LeadScoreInput,
  type LeadSource,
  roleCan,
  type PermissionCapability,
  scoreLead,
} from '@firmivra/types';
import { legacyFirmRole, type TenantRole } from '../common/request-context.js';
import { displayStatus } from '../appointments/scheduling-map.js';
import { notFound } from './leads.service.js';

/** The member acting: Staff reach only the leads assigned to them (Owner and Admin: all). */
export interface PipelineActor {
  userId: string;
  role: Exclude<TenantRole, 'CLIENT'>;
}

/** The pipeline's statuses: everything but a Begin Online draft and an expired one. */
export const PIPELINE_STATUSES: LeadPipelineStatus[] = [
  'SUBMITTED',
  'IN_REVIEW',
  'CONTACTED',
  'IN_FOLLOW_UP',
  'APPOINTMENT_SCHEDULED',
  'QUALIFIED',
  'CONVERTED',
  'DECLINED',
  'LOST',
];

/** A closed lead has no follow-up (leads_r37_rules). */
export const CLOSED_STATUSES: LeadPipelineStatus[] = ['CONVERTED', 'DECLINED', 'LOST'];

export const SOURCE_LABELS: Record<LeadSource, string> = {
  BEGIN_ONLINE: 'Begin Online',
  WEBSITE_FORM: 'Website Form',
  FACEBOOK_AD: 'Facebook Ad',
  INSTAGRAM: 'Instagram',
  GOOGLE_AD: 'Google Ad',
  REFERRAL: 'Referral',
  PHONE_CALL: 'Phone Call',
  WALK_IN: 'Walk-In',
  EMAIL: 'Email',
  EVENT: 'Event',
  OTHER: 'Other',
};

/** Last contact is the newest of these activity rows. */
export const CONTACT_KINDS = [
  'EMAIL_SENT',
  'SMS_SENT',
  'CALL',
  'MEETING',
  'APPOINTMENT_SCHEDULED',
] as const;

const CONTACT_CHANNEL = {
  EMAIL_SENT: 'EMAIL',
  SMS_SENT: 'SMS',
  CALL: 'CALL',
  MEETING: 'APPOINTMENT',
  APPOINTMENT_SCHEDULED: 'APPOINTMENT',
} as const;

const CONTACT_FROM_DB = { EMAIL: 'EMAIL', PHONE: 'PHONE', TEXT: 'SMS' } as const;
export const CONTACT_TO_DB = { EMAIL: 'EMAIL', PHONE: 'PHONE', SMS: 'TEXT' } as const;

export const visibleLead = (businessId: string): Prisma.LeadWhereInput => ({
  businessId,
  status: { in: PIPELINE_STATUSES },
});

/** Staff reach their own leads; every other role the whole firm's (the grid decides the actions). */
export function reach(actor: PipelineActor): Prisma.LeadWhereInput {
  return legacyFirmRole(actor.role) === 'STAFF' ? { assignedUserId: actor.userId } : {};
}

/** 403 unless the member's grid gives the capability (bulk assign/stage, campaigns, archive). */
export function requireCapability(actor: PipelineActor, capability: PermissionCapability): void {
  if (!roleCan(actor.role, 'LEADS', capability)) {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'You do not have access to this action',
    });
  }
}

/**
 * Delete (the archive) and Restore: Firm Admin only, the Owner and the Admin, over and above the
 * grid (L11 of Octavia's Leads review; Rasel, Oct 24). 403 for everyone else.
 */
export function requireFirmAdmin(actor: PipelineActor): void {
  if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Only an Owner or Admin can delete or restore leads',
    });
  }
}

export const invalid = (message: string, code = 'VALIDATION_FAILED') =>
  new BadRequestException({ code, message });

export const rowSelect = {
  id: true,
  number: true,
  firstName: true,
  lastName: true,
  businessName: true,
  email: true,
  phone: true,
  source: true,
  sourceDetail: true,
  priority: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  archivedAt: true,
  nextActionType: true,
  nextActionAt: true,
  nextActionNote: true,
  preferredContactMethods: true,
  service: { select: { id: true, name: true } },
  services: {
    orderBy: { createdAt: 'asc' },
    select: { service: { select: { id: true, name: true } } },
  },
  tags: { orderBy: { tag: { name: 'asc' } }, select: { tag: { select: { name: true } } } },
  // The campaign the lead joined last (a Communications campaign's audience, L7).
  commAudience: {
    where: { kind: 'LEAD', communication: { archivedAt: null } },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { communication: { select: { id: true, name: true } } },
  },
  assignedMember: { select: { userId: true, user: { select: { name: true } } } },
  activities: {
    where: { kind: { in: [...CONTACT_KINDS] } },
    orderBy: { occurredAt: 'desc' },
    take: 1,
    select: { kind: true, occurredAt: true },
  },
} satisfies Prisma.LeadSelect;
export type RowData = Prisma.LeadGetPayload<{ select: typeof rowSelect }>;

export function toRow(r: RowData, now = new Date()): LeadRow {
  const last = r.activities[0];
  const due = r.nextActionAt;
  return {
    id: r.id,
    number: `LD-${r.number}`,
    firstName: r.firstName,
    lastName: r.lastName,
    businessName: r.businessName,
    email: r.email,
    phone: r.phone,
    source: r.source,
    sourceDetail: r.sourceDetail,
    campaign: r.commAudience[0]?.communication ?? null,
    // The services chosen for the lead; a Begin Online lead has only its own service.
    services: r.services.length ? r.services.map((s) => s.service) : [r.service],
    // Begin Online leads have no priority; the pipeline shows them as Warm, the default for a new lead.
    priority: r.priority ?? 'WARM',
    stage: r.status as LeadPipelineStatus,
    lastContact: last
      ? {
          at: last.occurredAt.toISOString(),
          channel: CONTACT_CHANNEL[last.kind as (typeof CONTACT_KINDS)[number]],
        }
      : null,
    nextAction:
      r.nextActionType && due
        ? {
            type: r.nextActionType,
            dueAt: due.toISOString(),
            notes: r.nextActionNote,
            overdue: r.nextActionType !== 'CLOSE_LEAD' && due.getTime() < now.getTime(),
          }
        : null,
    assignedTo: r.assignedMember
      ? { userId: r.assignedMember.userId, name: r.assignedMember.user.name }
      : null,
    preferredContact: r.preferredContactMethods.map((m) => CONTACT_FROM_DB[m]),
    tags: r.tags.map((t) => t.tag.name),
    createdAt: r.createdAt.toISOString(),
  };
}

export const activitySelect = {
  id: true,
  kind: true,
  occurredAt: true,
  summary: true,
  status: true,
  metadata: true,
  actor: { select: { userId: true, user: { select: { name: true } } } },
} satisfies Prisma.LeadActivitySelect;
type ActivityData = Prisma.LeadActivityGetPayload<{ select: typeof activitySelect }>;

const ACTIVITY_LABELS: Partial<Record<ActivityData['kind'], string>> = {
  EMAIL_SENT: 'Email sent',
  SMS_SENT: 'Text message sent',
  CALL: 'Call',
  MEETING: 'Meeting',
  NOTE: 'Note added',
  FOLLOW_UP: 'Follow-up set',
  FOLLOW_UP_COMPLETED: 'Follow-up completed',
  APPOINTMENT_SCHEDULED: 'Appointment scheduled',
  TAG_ADDED: 'Tag added',
  FORM_SUBMITTED: 'Intake form submitted',
  CONVERTED: 'Converted to client',
  DOCUMENT: 'Document uploaded',
  CAMPAIGN: 'Added to a campaign',
};

/** "Lead created from Facebook Ad", "Email sent: Welcome". A note's text is never in the label. */
export function activityLabel(a: ActivityData, source: LeadSource): string {
  if (a.kind === 'CREATED') return `Lead created from ${SOURCE_LABELS[source]}`;
  if (a.kind === 'STATUS_CHANGED') {
    // R2 15: a merge is told on both leads, with the other's number.
    const merge = a.metadata as { mergedFrom?: string; mergedInto?: string } | null;
    if (merge?.mergedFrom) return `Merged from ${merge.mergedFrom}`;
    if (merge?.mergedInto) return `Merged into ${merge.mergedInto}`;
    return `Status changed to ${a.status ? LEAD_STATUS_LABELS[a.status as LeadPipelineStatus] : 'a new status'}`;
  }
  if (a.kind === 'ASSIGNED') {
    const assigned = a.metadata as { assigned?: boolean; ruleName?: string };
    // R2 17a: an owner a routing rule gave (lead-routing.service.ts), named as the rule was then.
    if (assigned.ruleName) return `Assigned by rule: ${assigned.ruleName}`;
    return assigned.assigned ? 'Lead assigned' : 'Lead unassigned';
  }
  const base = ACTIVITY_LABELS[a.kind] ?? 'Activity';
  if (!a.summary || a.kind === 'NOTE') return base;
  // Leads Review 3 (Original 7): a summary that already names its kind ("Call: Connected", the
  // call dialog's) is not named twice.
  return a.summary.startsWith(`${base}:`) ? a.summary : `${base}: ${a.summary}`;
}

/**
 * R2 17a: the plain "Lead assigned" rows that a routing rule's own ASSIGNED row replaces (written
 * by the leads_activity trigger in the same change), left out of the lead's timeline so the change
 * shows once, by its rule. A lead has few ASSIGNED rows.
 */
export async function replacedActivityIds(
  tx: TxClient,
  businessId: string,
  leadId: string,
): Promise<string[]> {
  const rows = await tx.leadActivity.findMany({
    where: { businessId, leadId, kind: 'ASSIGNED' },
    select: { metadata: true },
  });
  return rows.flatMap((r) => {
    const replaces = (r.metadata as { replaces?: unknown } | null)?.replaces;
    return typeof replaces === 'string' ? [replaces] : [];
  });
}

export function toActivity(a: ActivityData, source: LeadSource): LeadActivity {
  return {
    id: a.id,
    at: a.occurredAt.toISOString(),
    kind: a.kind,
    label: activityLabel(a, source),
    by: a.actor ? { userId: a.actor.userId, name: a.actor.user.name } : null,
  };
}

const profileSelect = {
  ...rowSelect,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  bestTimeToContact: true,
  dateOfBirth: true,
  // R2 17: the rule that gave the lead its owner.
  assignedByRule: { select: { id: true, name: true } },
  // R2 15: the merge links, both ways.
  mergedInto: { select: { id: true, firstName: true, lastName: true, number: true } },
  mergedFrom: {
    orderBy: [{ mergedAt: 'desc' }, { id: 'asc' }],
    select: { id: true, firstName: true, lastName: true, number: true },
  },
  contactPoints: {
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { kind: true, value: true, label: true },
  },
  engagement: { select: { client: { select: { id: true, displayName: true } } } },
  _count: { select: { intakes: true } },
} satisfies Prisma.LeadSelect;

/** One lead the member reaches, as the Lead Profile; 404 for anyone else's, a draft or an archived lead. */
/** Every step: unfinished first by date, then the finished ones, newest first. */
export async function followUpsOf(
  tx: TxClient,
  businessId: string,
  leadId: string,
): Promise<LeadFollowUp[]> {
  const rows = await tx.leadFollowUp.findMany({
    where: { businessId, leadId },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      actionType: true,
      dueAt: true,
      note: true,
      doneAt: true,
      outcome: true,
      // R2 19: a step a sequence made.
      mode: true,
      assignee: { select: { userId: true, user: { select: { name: true } } } },
      sequenceRun: { select: { template: { select: { name: true } } } },
    },
  });
  const view = (r: (typeof rows)[number]): LeadFollowUp => ({
    id: r.id,
    type: r.actionType,
    dueAt: r.dueAt.toISOString(),
    notes: r.note,
    doneAt: r.doneAt?.toISOString() ?? null,
    outcome: r.outcome,
    sequence: r.sequenceRun?.template.name ?? null,
    assignedTo: r.assignee ? { userId: r.assignee.userId, name: r.assignee.user.name } : null,
    mode: r.mode,
  });
  const open = rows.filter((r) => !r.doneAt).map(view);
  const done = rows
    .filter((r) => r.doneAt)
    .sort((a, b) => (b.doneAt as Date).getTime() - (a.doneAt as Date).getTime())
    .map(view);
  return [...open, ...done];
}

/**
 * The steps, or, for a lead whose next action predates the steps (not adopted yet), that next
 * action shown as its one unfinished step (read only: it is adopted on the first change).
 */
async function followUpsOrLegacy(
  tx: TxClient,
  businessId: string,
  leadId: string,
  lead: {
    nextActionType: LeadFollowUp['type'] | null;
    nextActionAt: Date | null;
    nextActionNote: string | null;
  },
): Promise<LeadFollowUp[]> {
  const steps = await followUpsOf(tx, businessId, leadId);
  if (steps.some((s) => !s.doneAt) || !lead.nextActionType || !lead.nextActionAt) return steps;
  return [
    {
      id: leadId,
      type: lead.nextActionType,
      dueAt: lead.nextActionAt.toISOString(),
      notes: lead.nextActionNote,
      doneAt: null,
      outcome: null,
    },
    ...steps,
  ];
}

/**
 * Lead scoring v1 (score.ts): the lead's contact details, source and stage, what was recorded on
 * it in the last 30 days, and how long it has waited. What counts as activity: a logged call
 * (CALL), a meeting or appointment (MEETING, APPOINTMENT_SCHEDULED) and a submitted form
 * (FORM_SUBMITTED) on the lead's timeline. A reply from the lead is not recorded anywhere yet (a
 * lead's thread holds only the firm's messages: messages_rules needs a client's portal login for a
 * message to the firm), so replies count 0 until replies are kept. The wait runs from the newest
 * timeline row of any kind (the database writes one when the lead is made).
 */
async function leadScoreOf(
  tx: TxClient,
  businessId: string,
  leadId: string,
  lead: {
    row: LeadRow;
    status: LeadScoreInput['status'];
    createdAt: Date;
    newestActivityAt: Date | null;
  },
): Promise<LeadScore> {
  const now = new Date();
  const recent = await tx.leadActivity.findMany({
    where: {
      businessId,
      leadId,
      occurredAt: { gte: leadScoreActivitySince(now) },
      kind: { in: ['CALL', 'MEETING', 'APPOINTMENT_SCHEDULED', 'FORM_SUBMITTED'] },
    },
    select: { kind: true },
  });
  const count = (...kinds: string[]) => recent.filter((a) => kinds.includes(a.kind)).length;
  return scoreLead({
    hasEmail: !!lead.row.email,
    hasPhone: !!lead.row.phone,
    services: lead.row.services.length,
    source: lead.row.source,
    status: lead.status,
    recent: {
      replies: 0,
      calls: count('CALL'),
      meetings: count('MEETING', 'APPOINTMENT_SCHEDULED'),
      forms: count('FORM_SUBMITTED'),
    },
    idleDays: idleDaysSince(lead.newestActivityAt ?? lead.createdAt, now),
  });
}

export async function loadProfile(
  tx: TxClient,
  businessId: string,
  actor: PipelineActor,
  id: string,
  { archived = false, unrestricted = false } = {},
): Promise<LeadProfile> {
  const r = await tx.lead.findFirst({
    where: {
      AND: [
        visibleLead(businessId),
        unrestricted ? {} : reach(actor),
        { id },
        // A merged lead stays archived but opens, read only (R2 15): its writes need an open lead.
        archived ? {} : { OR: [{ archivedAt: null }, { mergedIntoLeadId: { not: null } }] },
      ],
    },
    select: profileSelect,
  });
  if (!r) throw notFound();
  const replaced = await replacedActivityIds(tx, businessId, id);
  const recent = await tx.leadActivity.findMany({
    where: { businessId, leadId: id, ...(replaced.length ? { id: { notIn: replaced } } : {}) },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: activitySelect,
  });
  // Possible duplicates (L13): the same email or phone on another lead or client the member
  // reaches. Warned and linked on screen, never merged.
  const same = [
    { email: { equals: r.email, mode: 'insensitive' as const } },
    ...(r.phone ? [{ phone: r.phone }] : []),
  ];
  const ownClient = r.engagement?.client.id;
  const [twinLeads, twinClients] = await Promise.all([
    tx.lead.findMany({
      where: {
        AND: [visibleLead(businessId), reach(actor), { archivedAt: null, id: { not: id } }],
        OR: same,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
      select: { id: true, firstName: true, lastName: true },
    }),
    tx.client.findMany({
      where: {
        businessId,
        archivedAt: null,
        ...(ownClient ? { id: { not: ownClient } } : {}),
        ...(legacyFirmRole(actor.role) === 'STAFF' ? { assignedUserId: actor.userId } : {}),
        OR: same,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
      select: { id: true, displayName: true },
    }),
  ]);
  const address = [
    r.addressLine1,
    r.addressLine2,
    [r.city, r.state, r.postalCode].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ');
  const row = toRow(r);
  return {
    ...row,
    score: await leadScoreOf(tx, businessId, id, {
      row,
      status: r.status,
      createdAt: r.createdAt,
      newestActivityAt: recent[0]?.occurredAt ?? null,
    }),
    address: address || null,
    dateOfBirth: r.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    assignedByRule: r.assignedByRule,
    otherContacts: r.contactPoints,
    mergedFrom: r.mergedFrom.map(leadRef),
    mergedInto: r.mergedInto ? leadRef(r.mergedInto) : null,
    bestTimeToContact: r.bestTimeToContact,
    recentActivity: recent.map((a) => toActivity(a, r.source)),
    // P4-1: the lead's appointments still to come (a converted lead's too).
    upcomingAppointments: await leadAppointmentsOf(tx, businessId, id, { upcoming: true }),
    openTasks: (await leadTasksOf(tx, businessId, id)).filter((t) => !t.done),
    client: r.engagement
      ? { id: r.engagement.client.id, name: r.engagement.client.displayName }
      : null,
    beginOnline: r._count.intakes > 0,
    duplicates: {
      leads: twinLeads.map((l) => ({ id: l.id, name: `${l.firstName} ${l.lastName}`.trim() })),
      clients: twinClients.map((c) => ({ id: c.id, name: c.displayName })),
    },
    // L8: the steps; a next action set before steps existed shows as the first one.
    followUps: await followUpsOrLegacy(tx, businessId, id, r),
    // R2 19: the sequences applied, newest first.
    sequences: (
      await tx.leadSequenceRun.findMany({
        where: { businessId, leadId: id },
        orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: {
          id: true,
          templateId: true,
          appliedAt: true,
          stoppedAt: true,
          stopReason: true,
          template: { select: { name: true } },
        },
      })
    ).map((run) => ({
      id: run.id,
      templateId: run.templateId,
      name: run.template.name,
      appliedAt: run.appliedAt.toISOString(),
      stoppedAt: run.stoppedAt?.toISOString() ?? null,
      stopReason: run.stopReason,
    })),
    archivedAt: r.archivedAt?.toISOString() ?? null,
    version: r.updatedAt.toISOString(),
  };
}

/** R2 2: a lead's tasks (tasks.lead_id): open ones first by due date, then the done ones. */
export async function leadTasksOf(
  tx: TxClient,
  businessId: string,
  leadId: string,
): Promise<LeadTask[]> {
  const rows = await tx.task.findMany({
    where: { businessId, leadId, archivedAt: null, status: { in: ['OPEN', 'DONE'] } },
    // OPEN before DONE (the enum's order).
    orderBy: [{ status: 'asc' }, { dueOn: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    take: 200,
    select: {
      id: true,
      title: true,
      dueOn: true,
      priority: true,
      status: true,
      assignedMember: { select: { userId: true, user: { select: { name: true } } } },
    },
  });
  return rows.map((t) => ({
    id: t.id,
    title: t.title,
    dueOn: t.dueOn?.toISOString().slice(0, 10) ?? null,
    priority: t.priority,
    done: t.status === 'DONE',
    assignedTo: t.assignedMember
      ? { userId: t.assignedMember.userId, name: t.assignedMember.user.name }
      : null,
  }));
}

/** A lead named with its number, as the merge links show it. */
const leadRef = (l: { id: string; firstName: string; lastName: string; number: number }) => ({
  id: l.id,
  name: `${l.firstName} ${l.lastName}`.trim(),
  number: `LD-${l.number}`,
});

/** The lead held for this transaction, if the member reaches it: 404 otherwise. */
export async function lockLead(tx: TxClient, businessId: string, actor: PipelineActor, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM leads WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid
      AND status::text NOT IN ('DRAFT', 'EXPIRED') FOR UPDATE`;
  if (!rows[0]) throw notFound();
  const lead = await tx.lead.findFirst({
    where: { AND: [visibleLead(businessId), reach(actor), { id }] },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      serviceId: true,
      taxYear: true,
      sourceDetail: true,
      status: true,
      source: true,
      updatedAt: true,
      archivedAt: true,
      assignedUserId: true,
      declineReason: true,
      nextActionType: true,
    },
  });
  if (!lead) throw notFound();
  return lead;
}

/**
 * P4-1: the lead's appointments (appointments.lead_id): its own (no client yet) and, once it
 * converted, the ones that took its client. Newest first; `upcoming`: the scheduled ones still to
 * come, soonest first, at most five. Times, type, staff member, status and the client it went to:
 * never notes or instructions.
 */
export async function leadAppointmentsOf(
  tx: TxClient,
  businessId: string,
  leadId: string,
  { upcoming = false } = {},
): Promise<LeadAppointment[]> {
  const rows = await tx.appointment.findMany({
    where: {
      businessId,
      leadId,
      ...(upcoming ? { status: 'SCHEDULED' as const, startsAt: { gte: new Date() } } : {}),
    },
    orderBy: upcoming
      ? [{ startsAt: 'asc' }, { id: 'asc' }]
      : [{ startsAt: 'desc' }, { id: 'desc' }],
    take: upcoming ? 5 : 200,
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      status: true,
      rescheduleCount: true,
      confirmedAt: true,
      clientId: true,
      client: { select: { displayName: true } },
      type: { select: { name: true } },
      staff: { select: { userId: true, user: { select: { name: true } } } },
    },
  });
  return rows.map((a) => ({
    id: a.id,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt.toISOString(),
    type: a.type?.name ?? null,
    staff: { userId: a.staff.userId, name: a.staff.user.name },
    status: displayStatus(a),
    client: a.clientId && a.client ? { id: a.clientId, name: a.client.displayName } : null,
  }));
}

/** An active member of the firm (404 for anyone else: another firm's, invited or deactivated). */
export async function requireActiveMember(tx: TxClient, businessId: string, userId: string) {
  const m = await tx.membership.findFirst({
    where: { businessId, userId, status: 'ACTIVE' },
    select: { userId: true },
  });
  if (!m) throw notFound();
}

/** A phone number in E.164 for a text, or null when it cannot be one (US numbers may omit +1). */
export function toE164(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+'))
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}
