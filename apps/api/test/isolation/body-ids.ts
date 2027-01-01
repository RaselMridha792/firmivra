// The record ids a route's body names, read from its zod schema, for the isolation suite's body
// swaps. It fails closed: a zod type it can't read throws, and a body it can't find a schema for
// is reported, so a new kind of body can't slip past the sweep with no ids found.
import type { Type } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';

export interface BodyIdField {
  /** Dotted for a nested field (`related.id`); `*` stands for any key of a record. */
  path: string;
  /** The field takes a list of ids. */
  list: boolean;
}

/**
 * Body uuids that name no record, each tied to the routes that send it, and why. Any other uuid,
 * and any field named `...Id`, `...Ids` or `ids`, is a record id and needs the case's `bodyIds`.
 */
export const NOT_RECORDS: { field: string; routes: RegExp; why: string }[] = [
  {
    field: 'requestId',
    routes:
      /^POST \/api\/v1\/business\/(settings\/profile\/change-requests|billing\/requests|support\/messages)$/,
    why: "the dialog's retry key (the support ticket's idempotency key): the same key answers the firm's own request and another firm's key is 409 CONFLICT, never its ticket (profile-changes.e2e, firm-billing.e2e, support-messages.e2e) (R60, R55)",
  },
  {
    field: 'requestId',
    routes: /^POST \/api\/v1\/business\/firmivra-requests\/:id\/replies$/,
    why: "the answer's retry key (SA-FRM-F06): looked up only in the firm's own audit rows, so another firm's key is a new answer to this firm's own request, never theirs (admin-firm-info-request.e2e) (R60)",
  },
  {
    field: 'providerId',
    routes: /^POST \/api\/v1\/business\/payroll\/clients\/:id\/workers\/:workerId\/match$/,
    why: "the payroll provider's own number for a worker: looked up only in the last sync of the client's own connection (payroll-provider-sync.e2e) (Payroll Review 3 F01/B03)",
  },
  ...['details.employeeId', 'compensation.payrollId'].map((field) => ({
    field,
    routes: /^(POST|PATCH) \/api\/v1\/business\/staff(\/:id)?$/,
    why: "the firm's own HR or payroll number (free text), not a record (R55)",
  })),
  {
    field: 'compensation.payrollId',
    routes: /^(POST|PUT) \/api\/v1\/business\/staff-drafts(\/:id)?$/,
    why: 'the payroll number typed in a Create Staff draft (free text), not a record (Staff Review 3 R07)',
  },
  {
    field: 'payrollId',
    routes: /^PUT \/api\/v1\/business\/staff\/:id\/compensation$/,
    why: "the payroll system's number for the member (free text), not a record (R55)",
  },
  ...[
    'data.account.departmentIds',
    'data.account.customRoleId',
    'data.details.supervisorId',
    'data.details.employeeId',
    'data.details.primaryTeamId',
    'data.details.backupTeamId',
  ].map((field) => ({
    field,
    routes: /^(POST|PUT) \/api\/v1\/business\/staff-drafts(\/:id)?$/,
    why: 'a draft keeps the Create Staff form as typed, read by no one but the firm; Create Staff checks each id when it is sent (staff-write.e2e) (R55)',
  })),
  {
    field: 'general.autoSubmissionId',
    routes: /^PUT \/api\/v1\/business\/intake-settings$/,
    why: 'a switch (give each submission a number), not a record (R55)',
  },
  {
    field: 'submissionId',
    routes: /^POST \/api\/v1\/business\/tax-returns\/:id\/filings\/:filingId\/attempts$/,
    why: "the tax authority's submission number (free text), not a record (R55)",
  },
  {
    field: 'assignedUserId',
    routes: /^POST \/api\/v1\/business\/tax-returns\/export$/,
    why: "the list's filter (preparer or reviewer): another firm's member matches no return of this firm, so nothing of theirs is read (R55)",
  },
  {
    field: 'serviceId',
    routes: /^POST \/api\/v1\/business\/tax-returns\/export$/,
    why: "the list's filter (D4, a dashboard card's tax service): another firm's service matches no return of this firm, so nothing of theirs is read (R60)",
  },
  ...['assignedUserId', 'serviceId', 'tagId'].map((field) => ({
    field,
    routes: /^POST \/api\/v1\/business\/clients\/export$/,
    why: "the list's filter (Clients export, E2 additions): another firm's member, service or tag matches no client of this firm, so nothing of theirs is read (R60)",
  })),
  {
    field: 'serviceIds',
    routes: /^POST \/api\/v1\/business\/clients\/export$/,
    why: "the list's filter (Clients Review 3 R07, several services): another firm's service matches no client of this firm, so nothing of theirs is read (clients-work.e2e) (R60)",
  },
  {
    field: 'tagId',
    routes: /^POST \/api\/v1\/business\/clients\/bulk$/,
    why: "a record of the other bulk action (TAG): the route's one case carries ASSIGN; clients-work.e2e refuses another firm's tag (404) and changes nothing (R60)",
  },
  ...['assignedUserId', 'serviceId', 'tagId'].map((field) => ({
    field,
    routes: /^POST \/api\/v1\/business\/clients\/export$/,
    why: "the list's filter (Clients export, E2 additions): another firm's member, service or tag matches no client of this firm, so nothing of theirs is read (R60)",
  })),
  {
    field: 'requestId',
    routes: /^POST \/api\/v1\/business\/compliance\/deadlines\/:id\/reminder-now$/,
    why: "the sender's retry key (one per opened dialog), not a record (Compliance Review 3)",
  },
  {
    field: 'idempotencyKey',
    routes: /^POST \/api\/v1\/business\/intakes\/send$/,
    why: "the sender's retry key, not a record (R55)",
  },
  ...['categoryId', 'reviewerUserId'].map((field) => ({
    field,
    routes: /^POST \/api\/v1\/business\/documents\/bulk$/,
    why: "records of the other bulk actions (RECLASSIFY, ASSIGN_REVIEWER): one case per route carries MOVE; documents-library.e2e refuses another firm's category and reviewer (R55)",
  })),
  {
    field: 'recipient.userId',
    routes: /^POST \/api\/v1\/business\/(documents\/:id\/shares|document-request-packets)$/,
    why: "the MEMBER recipient variant's member: one case per route carries the CLIENT variant (a body has one variant, so a swap of the other's field would change nothing); documents-requests.e2e refuses another firm's member for both (NOT_A_MEMBER) (R55)",
  },
  // Invoices Review 3 R06: `related.invoiceId` is kept now (a booking, its edit and a draft), so
  // their cases name it (cases/appointments.ts).
  ...(['bookkeepingEngagementId', 'taskId', 'documentRequestId'] as const).map((name) => ({
    field: `related.${name}`,
    routes:
      /^(POST \/api\/v1\/business\/appointments\/schedule|PATCH \/api\/v1\/business\/appointments\/:id\/details|(POST|PUT) \/api\/v1\/business\/appointment-drafts(\/:id)?)$/,
    why: 'appointments keep no link to a related item yet: any value is refused 400 and never read (R58)',
  })),
  {
    // Tax Returns Review Two F06 (R56): a booking and its edit keep the return (their cases
    // name it); a draft still refuses any related item 400.
    field: 'related.taxReturnId',
    routes: /^(POST|PUT) \/api\/v1\/business\/appointment-drafts(\/:id)?$/,
    why: 'a draft refuses any related item 400 and never reads it; the booking and its edit keep the return and their cases name it (R56)',
  },
  {
    field: 'related.intakeFormId',
    routes:
      /^(PATCH \/api\/v1\/business\/appointments\/:id\/details|(POST|PUT) \/api\/v1\/business\/appointment-drafts(\/:id)?)$/,
    why: 'Edit and drafts send no intake form: any value is refused 400 and never read; Schedule reads it (cases/appointments.ts, Review 2 row 9) (R60)',
  },
  {
    field: 'busyCalendarIds',
    routes: /^PUT \/api\/v1\/business\/availability\/:userId\/rules$/,
    why: 'ids of connected external calendars (plain text, not records of the firm); no calendar is connected yet, so any value is refused 400 (R58)',
  },
  ...[
    ['eligibleStaffUserIds', 'staff who may take the type'],
    ['officeIds', 'offices the type is offered at'],
    ['requiredIntakeFormId', 'the intake form the type requires'],
  ].map(([field, what]) => ({
    field: field!,
    routes: /^PUT \/api\/v1\/business\/appointment-types\/:id\/config$/,
    why: `${what}: no table keeps it yet, so any value is refused 400 and never read (R58)`,
  })),
  {
    field: 'senderId',
    routes: /^PATCH \/api\/v1\/business\/communications\/:id$/,
    why: 'a connected email or SMS provider of the firm; a sender is found only among the firm own healthy connections, so the id of another firm is refused 400 (communications.e2e.test.ts). A connection is unique per provider, so a world cannot hold one without changing what the other cases see (R55)',
  },
  {
    field: 'leadId',
    routes: /^PUT \/api\/v1\/business\/communications\/consent$/,
    why: 'names a client or a lead, never both (the schema refuses two); the lead is looked up through the same reach as the client, which the clientId case covers (R55)',
  },
  {
    field: 'campaignId',
    routes: /^POST \/api\/v1\/business\/leads\/bulk$/,
    why: "the bulk bar's case is the ASSIGN variant of a strict union; the CAMPAIGN variant's campaign (a Communications campaign, L7) is checked by lead-campaigns.e2e.test.ts: another firm's is 404 and changes nothing (R55)",
  },
  ...['filters.serviceId', 'filters.assignedUserId', 'filters.campaignId'].map((field) => ({
    field,
    routes: /^POST \/api\/v1\/business\/leads\/export$/,
    why: "the Leads list's filter (Leads R2 16, export the list as filtered): another firm's service, member or campaign matches no lead of this firm, so nothing of theirs is read (R55)",
  })),
  {
    field: 'ids',
    routes: /^POST \/api\/v1\/business\/leads\/(bulk|messages|bulk-convert)$/,
    why: 'the leads the member selected: by contract (LeadBulkResult, BulkConvertLeadsResult) a lead that is not found or not theirs is skipped (200), not refused; leads-pipeline.e2e.test.ts checks that another firm changes and messages none (R57), and leads-bulk-convert.e2e.test.ts that it converts none (R55)',
  },
  {
    field: 'idempotencyKey',
    routes: /./,
    why: 'a key the client makes up so a retry is not done twice; it names no record (#209, #222)',
  },
  {
    field: 'related.id',
    routes: /^POST \/api\/v1\/business\/clients\/:id\/message-threads$/,
    why: 'echoed back on the thread as a link; the service never reads the record it names',
  },
  {
    field: 'lineItems.id',
    routes: /^POST \/api\/v1\/business\/catalog\/services$/,
    why: 'a new service has no lines yet: the service refuses any line id (400), so the field names no record (R55)',
  },
  {
    field: 'addOns.id',
    routes: /^POST \/api\/v1\/business\/catalog\/(services|packages)$/,
    why: 'a new service or package has no add-ons yet: any add-on id is refused (400), so the field names no record (R55)',
  },
  {
    field: 'addOns.linkedServiceId',
    routes: /^(POST|PATCH) \/api\/v1\/business\/catalog\/packages(\/:id)?$/,
    why: 'package add-ons cannot link a service yet (service_package_add_ons links a service add-on row): any value is refused (400) (R55)',
  },
  {
    field: 'target.report.sharedWithUserIds',
    routes: /^POST \/api\/v1\/business\/reports\/schedules$/,
    why: 'the sharing list of a report saved together with its schedule (target kind NEW, which this case cannot also be SAVED): each person must be a member of the firm (409 NOT_A_MEMBER), checked by the code POST /reports/saved uses, which has its own case (R55)',
  },
  {
    field: 'layout.boxes.id',
    routes: /^PUT \/api\/v1\/business\/tax-planning\/plans\/:id\/layout$/,
    why: 'a text box’s own id inside the saved layout (JSON), made in the browser; it names no record (Tax Planning R02)',
  },
  {
    field: 'layout.pictures.id',
    routes: /^PUT \/api\/v1\/business\/tax-planning\/plans\/:id\/layout$/,
    why: 'a picture placed in the layout: only a file uploaded for this plan, under the plan’s own folder in the firm’s prefix, is taken (else 400), so another firm’s picture id names nothing here; tax-plan-layout-editing.e2e.test.ts sends one (Tax Planning R02)',
  },
  ...['document.sections.id', 'document.sections.blocks.id'].map((field) => ({
    field,
    routes: /^PUT \/api\/v1\/business\/advisory\/plans\/:id\/document$/,
    why: 'a section’s or a block’s own id inside the saved document (JSON), made in the browser; it names no record (Business Advisory BP-05)',
  })),
  ...[
    ['document.sections.blocks.pictureId', 'a picture placed in the document'],
    ['document.letterhead.logo.pictureId', 'the logo in the document’s margins (BP-08)'],
  ].map(([field, what]) => ({
    field: field!,
    routes: /^PUT \/api\/v1\/business\/advisory\/plans\/:id\/document$/,
    why: `${what}: only a file uploaded for this plan, under the plan’s own folder in the firm’s prefix, is taken (else 400), so another firm’s picture id names nothing here; advisory-plan-document.e2e.test.ts sends one (Business Advisory BP-05)`,
  })),
  {
    field: 'checklist.id',
    routes: /^POST \/api\/v1\/business\/tasks(\/drafts)?$/,
    why: 'a new task or draft has no checklist steps yet: any step id is refused (400), so the field names no record (R55, R1)',
  },
  ...[
    [
      'userId',
      'ASSIGN: the assignee is checked against the firm’s active members (409 NOT_A_MEMBER)',
    ],
    [
      'planId',
      'ADD_TO_PLAN: looked up among the opportunity’s own client’s plans in the firm (404)',
    ],
    [
      'appointmentId',
      'SCHEDULE_DISCUSSION: looked up among the opportunity’s own client’s appointments (404)',
    ],
  ].map(([field, why]) => ({
    field: field as string,
    routes: /^POST \/api\/v1\/business\/tax-planning\/opportunities\/:id\/actions$/,
    why: `one action's id (${why}); each action has its own fields, so one request cannot carry them all: tax-planning.e2e.test.ts sends each (R55)`,
  })),
  ...['signature.agreements.agreementId', 'signature.acknowledgments.agreementId'].map((field) => ({
    field,
    routes:
      /^POST \/api\/v1\/portal\/:firmSlug\/(me\/intakes\/:id\/submit|begin\/:formPath\/draft\/submit)$/,
    why: "compared with the firm's current agreement block inside the firm's own transaction (R14's sign()); any other id is 409 AGREEMENT_OUTDATED, and the record it names is never read",
  })),
];

// A uuid field not named like an id is found by its zod format (`z.uuid()`, `.uuid()`); one checked
// only by a regex (`z.string().regex(...)`) is missed.
const ID_NAME = /(Id|Ids)$|^ids$/;
const UUID_FORMATS = new Set(['uuid', 'guid']);
/** Types with nothing inside: no field, so no id field. */
const LEAVES = new Set([
  'string',
  'number',
  'int',
  'bigint',
  'boolean',
  'date',
  'enum',
  'literal',
  'null',
  'undefined',
  'nan',
  'never',
  'void',
  'template_literal',
  'transform',
]);
const WRAPPERS = new Set([
  'optional',
  'nullable',
  'default',
  'prefault',
  'readonly',
  'catch',
  'nonoptional',
]);

type Def = Record<string, unknown> & { type?: string };
const defOf = (schema: unknown): Def | undefined =>
  (schema as { _zod?: { def?: Def } } | undefined)?._zod?.def;

/** Is the schema, under its wrappers, a uuid (`many`: a list of them)? */
function isUuid(schema: unknown, many = false): boolean {
  const def = defOf(schema);
  if (!def) return false;
  if (WRAPPERS.has(def.type ?? '')) return isUuid(def.innerType, many);
  if (def.type === 'pipe') return isUuid(def.in, many) || isUuid(def.out, many);
  if (def.type === 'array') return !many && isUuid(def.element, true);
  if (def.type !== 'string') return false;
  const formats = [def.format, ...((def.checks as unknown[]) ?? []).map((c) => defOf(c)?.format)];
  return formats.some((f) => UUID_FORMATS.has(String(f)));
}

/** Is it, under its wrappers, a list? */
function isList(schema: unknown): boolean {
  const def = defOf(schema);
  if (WRAPPERS.has(def?.type ?? '')) return isList(def?.innerType);
  if (def?.type === 'pipe') return isList(def.in) || isList(def.out);
  return def?.type === 'array';
}

/** The record-id fields of a zod schema. Throws on a type it can't look inside. */
export function idFields(schema: unknown, path = '', depth = 0): BodyIdField[] {
  const def = defOf(schema);
  const type = def?.type ?? String(schema);
  // A lazy schema that refers to itself ends here too: deeper than any body the API takes.
  if (!def) throw new Error(`${path || 'body'}: cannot read zod type ${type}`);
  if (depth > 20) throw new Error(`${path || 'body'}: deeper than 20 levels (a recursive schema?)`);
  const inner = (s: unknown, p = path) => idFields(s, p, depth + 1);
  const at = (key: string) => (path ? `${path}.${key}` : key);
  // A uuid anywhere (in a union, a record, a tuple, a list of lists) is a record id.
  if (isUuid(schema)) return [{ path: path || '*', list: isList(schema) }];
  if (LEAVES.has(type)) return [];
  if (WRAPPERS.has(type)) return inner(def.innerType);
  switch (type) {
    case 'object': {
      const shape = Object.entries(def.shape as Record<string, unknown>);
      const open = def.catchall !== undefined && defOf(def.catchall)?.type !== 'never';
      return dedupe([
        ...shape.flatMap(([key, field]) =>
          ID_NAME.test(key) || isUuid(field)
            ? [{ path: at(key), list: isList(field) }]
            : inner(field, at(key)),
        ),
        ...(open ? inner(def.catchall, at('*')) : []),
      ]);
    }
    case 'pipe':
      // A custom check in front of a readable shape (contract B's answers): the shape is the body.
      if (defOf(def.in)?.type === 'custom') return inner(def.out);
      return dedupe([...inner(def.in), ...inner(def.out)]);
    case 'array':
      return inner(def.element);
    case 'union':
      return dedupe((def.options as unknown[]).flatMap((o) => inner(o)));
    case 'intersection':
      return dedupe([...inner(def.left), ...inner(def.right)]);
    case 'lazy':
      return inner((def.getter as () => unknown)());
    case 'tuple':
      return dedupe(
        [...(def.items as unknown[]), ...(def.rest ? [def.rest] : [])].flatMap((s) => inner(s)),
      );
    case 'record':
      return inner(def.valueType, at('*'));
    default:
      throw new Error(`${path || 'body'}: cannot read zod type ${type}`);
  }
}

const dedupe = (fields: BodyIdField[]) => [...new Map(fields.map((f) => [f.path, f])).values()];

/**
 * The route's body id fields, less NOT_RECORDS, from its `@Body` args' zod pipes; or why the
 * suite can't read them. A bare `@Body()` next to one with a zod schema is fine (appointment
 * types read which keys were sent); a body with no readable schema, or one property read alone
 * (`@Body('clientId')`), is not.
 */
export function bodyIdFields(
  controller: Type,
  handlerName: string,
  key: string,
): { fields: BodyIdField[]; unreadable?: string } {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, handlerName) ?? {}) as Record<
    string,
    { data?: unknown; pipes?: unknown[] }
  >;
  const bodies = Object.entries(args)
    .filter(([k]) => k.split(':')[0] === String(RouteParamtypes.BODY))
    .map(([, arg]) => arg);
  if (bodies.length === 0) return { fields: [] };
  const unreadable = 'the body has no zod schema the suite can read';
  if (bodies.some((b) => b.data !== undefined)) return { fields: [], unreadable };
  const schemas = bodies
    .flatMap((b) => b.pipes ?? [])
    .map((pipe) => (pipe as { schema?: unknown }).schema)
    .filter((s) => defOf(s));
  if (schemas.length === 0) return { fields: [], unreadable };
  try {
    const fields = dedupe(schemas.flatMap((s) => idFields(s)));
    const exempt = (f: BodyIdField) =>
      NOT_RECORDS.some((n) => n.field === f.path && n.routes.test(key));
    return { fields: fields.filter((f) => !exempt(f)) };
  } catch (error) {
    return { fields: [], unreadable: `${unreadable}: ${(error as Error).message}` };
  }
}
