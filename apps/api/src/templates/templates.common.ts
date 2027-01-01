import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@firmivra/db';
import { AUTOMATION_TEMPLATE_KINDS } from '@firmivra/types';
import type {
  MemberRef,
  MessageTemplateKind,
  MessageTemplateRow,
  PermissionCapability,
  PermissionModule,
  TemplateCategory,
  TemplateErrorCode,
} from '@firmivra/types';
import type { ClientsActor } from '../clients/clients.service.js';
import type { TenantContext } from '../common/request-context.js';
import type { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { conflict, memberRef } from '../workspaces/common.js';
import { BUILT_IN_FIELDS, fieldsIn } from './merge-fields.js';

/** The errors of the Templates routes beyond NOT_FOUND (codes in packages/types/src/templates). */
const code = (c: TemplateErrorCode, message: string) => conflict(c, message);

export const templateErrors = {
  duplicateName: (what: string) =>
    code('DUPLICATE_NAME', `A ${what} with this name already exists`),
  saveConflict: () =>
    code('SAVE_CONFLICT', 'Someone saved this after you opened it. Reload and try again.'),
  automationInUse: (count: number) =>
    code(
      'AUTOMATION_IN_USE',
      `${count} active automation${count === 1 ? ' uses' : 's use'} this template. Confirm to change or archive it.`,
    ),
  categoryInUse: (count: number) =>
    code(
      'CATEGORY_IN_USE',
      `${count} template${count === 1 ? ' is' : 's are'} in this category. Move them, or merge the category into another, before archiving it.`,
    ),
  categoryNotAllowed: () =>
    code('CATEGORY_NOT_ALLOWED', 'Choose a category of this kind of template that is not archived'),
  notAutomationEligible: () =>
    code(
      'NOT_AUTOMATION_ELIGIBLE',
      'Only an active template of a kind automations support can be offered to them',
    ),
  notAMember: () => code('NOT_A_MEMBER', 'That person is not a member of the firm'),
  archived: () => code('TEMPLATE_ARCHIVED', 'Restore the template before changing it'),
  fieldInUse: (message: string) => code('FIELD_IN_USE', message),
  subjectRequired: () =>
    new BadRequestException({
      code: 'SUBJECT_REQUIRED',
      message: 'Write a subject before making this template active',
    }),
  notTheOwner: () =>
    new ForbiddenException({
      code: 'NOT_THE_OWNER',
      message: 'Only its owner, an Owner or an Admin can change this template',
    }),
  activateNotAllowed: () =>
    new ForbiddenException({
      code: 'ACTIVATE_NOT_ALLOWED',
      message:
        'Only an Owner, an Admin or someone with the Approve permission for Templates can make a template active',
    }),
  sensitiveFieldNotAllowed: (field: string) =>
    new ForbiddenException({
      code: 'SENSITIVE_FIELD_NOT_ALLOWED',
      message: `Only an Owner or an Admin can add [${field}] to a template`,
    }),
  deactivateNotAllowed: () =>
    new ForbiddenException({
      code: 'DEACTIVATE_NOT_ALLOWED',
      message:
        'Only an Owner, an Admin or someone with the Approve permission for Templates can deactivate a template',
    }),
  testRefused: () =>
    new BadRequestException({
      code: 'TEST_SEND_REFUSED',
      message: 'A test goes only to your own address or number',
    }),
  testUnavailable: () =>
    new ServiceUnavailableException({
      code: 'TEST_SEND_UNAVAILABLE',
      message: 'Test messages are not available yet',
      retryAfter: 60,
    }),
  testFailed: () =>
    new ServiceUnavailableException({
      code: 'TEST_SEND_FAILED',
      message: 'The test could not be sent. Try again later.',
      retryAfter: 60,
    }),
  smsNotSetUp: () =>
    new ServiceUnavailableException({
      code: 'TEST_SEND_SMS_NOT_SET_UP',
      message: 'Text messages are not set up for this firm yet.',
    }),
  /** A request that passed the contract but names something that is not the firm's. */
  invalid: (path: string, message: string) =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'The request is not valid',
      details: [{ path, message }],
    }),
};

/** Kinds whose messages have a subject or title: an active template of one needs it. */
export const SUBJECT_KINDS: ReadonlySet<MessageTemplateKind> = new Set([
  'EMAIL',
  'LETTER_NOTICE',
  'CAMPAIGN',
  'ANNOUNCEMENT',
]);

/** Kinds automations can start from or act with: the shared list (packages/types, P03, P04). */
export const AUTOMATION_KINDS: ReadonlySet<MessageTemplateKind> = new Set(
  AUTOMATION_TEMPLATE_KINDS,
);

/** Plain text, not markup: a text message and a task checklist. */
export const PLAIN_KINDS: ReadonlySet<MessageTemplateKind> = new Set(['SMS', 'TASK']);

/** Owner and Admin administer every template; the legacy Staff role only what it may see. */
export const isAdmin = (actor: ClientsActor) => actor.role !== 'STAFF';

/** A member writing a template; `approver`: Staff Management gives them Approve on Templates. */
export type TemplateActor = ClientsActor & { approver?: boolean };

/**
 * One right as the role guard reads it: the member's own change (Staff Management), then their
 * custom role's or their role's grid.
 */
export const holds = async (
  grants: Pick<PermissionGrantsService, 'memberCell' | 'canTenant'>,
  tenant: TenantContext,
  userId: string,
  module: PermissionModule,
  capability: PermissionCapability,
): Promise<boolean> =>
  (await grants.memberCell(tenant.businessId, userId, module, capability)) ??
  (await grants.canTenant(tenant, module, capability));

/** Templates Review 3 M19: who may make a template active, or take an active one back to draft. */
export const mayActivate = (actor: TemplateActor) =>
  actor.role === 'OWNER' || (actor.approver ?? isAdmin(actor));

/**
 * The templates the actor may see: Owner and Admin all; others their own, the team's, and those
 * shared with them (a SELECTED template lists its people in message_template_shares).
 */
export function visibleTo(actor: ClientsActor): Prisma.MessageTemplateWhereInput {
  if (isAdmin(actor)) return {};
  return {
    OR: [
      { ownerUserId: actor.userId },
      { access: 'TEAM' },
      { access: 'SELECTED', shares: { some: { userId: actor.userId } } },
    ],
  };
}

const SENSITIVE_FIELDS = new Map(
  BUILT_IN_FIELDS.filter((f) => f.sensitive).map((f) => [f.key.toLowerCase(), f.key]),
);

/**
 * R3-R09: Staff are not offered the sensitive fields (Balance Due, Payment Link, Payment Status,
 * Filing Status), so they may not add one either. A field already in the template (an Owner or
 * Admin put it there) may stay while Staff edit the rest. Throws for the first one added.
 */
export function checkSensitiveFields(
  actor: ClientsActor,
  after: (string | null | undefined)[],
  before: (string | null | undefined)[] = [],
): void {
  if (isAdmin(actor)) return;
  const had = new Set(fieldsIn(...before).map((f) => f.toLowerCase()));
  for (const f of fieldsIn(...after)) {
    const key = f.toLowerCase();
    const name = SENSITIVE_FIELDS.get(key);
    if (name && !had.has(key)) throw templateErrors.sensitiveFieldNotAllowed(name);
  }
}

/** Who may change a template: its owner, an Owner or Admin, or anyone for a team template. */
export const canEdit = (t: { ownerUserId: string; access: string }, actor: ClientsActor) =>
  isAdmin(actor) || t.ownerUserId === actor.userId || t.access === 'TEAM';

/** Who may change who sees it: its owner, an Owner or an Admin. */
export const canShare = (t: { ownerUserId: string }, actor: ClientsActor) =>
  isAdmin(actor) || t.ownerUserId === actor.userId;

export const rowInclude = (actorUserId: string) =>
  ({
    category: { select: { id: true, name: true } },
    favorites: { where: { userId: actorUserId }, select: { userId: true } },
    _count: { select: { uses: true } },
  }) satisfies Prisma.MessageTemplateInclude;

export type RowShape = Prisma.MessageTemplateGetPayload<{
  include: ReturnType<typeof rowInclude>;
}>;

/** A member who has left keeps their template; the name is then a stand-in. */
export function ownerRef(names: Map<string, string>, userId: string): MemberRef {
  return memberRef(names, userId) ?? { userId, name: 'Former member' };
}

export function toRow(t: RowShape, names: Map<string, string>): MessageTemplateRow {
  return {
    id: t.id,
    kind: t.kind,
    category: t.category ? { id: t.category.id, name: t.category.name } : null,
    name: t.name,
    description: t.description,
    subject: t.subject,
    tags: t.tags,
    status: t.status,
    access: t.access,
    starter: t.starterKey !== null,
    includeInAutomations: t.includeInAutomations,
    owner: ownerRef(names, t.ownerUserId),
    updatedBy: t.updatedByUserId ? memberRef(names, t.updatedByUserId) : null,
    version: t.version,
    favorite: t.favorites.length > 0,
    useCount: t._count.uses,
    updatedAt: t.updatedAt.toISOString(),
    linkedTemplateId: t.taskTemplateId ?? t.documentRequestTemplateId ?? t.intakeTemplateId ?? null,
  };
}

export function toCategory(
  c: {
    id: string;
    kind: MessageTemplateKind;
    name: string;
    description: string | null;
    sortOrder: number;
    archivedAt: Date | null;
  },
  templateCount: number,
): TemplateCategory {
  return {
    id: c.id,
    kind: c.kind,
    name: c.name,
    description: c.description,
    sortOrder: c.sortOrder,
    archivedAt: c.archivedAt?.toISOString() ?? null,
    templateCount,
  };
}

export const etagOf = (t: { updatedAt: Date }) => t.updatedAt.toISOString();
