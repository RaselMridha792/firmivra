import { z } from 'zod';
import { CalendarDate, MemberRef } from '../clients/schemas.js';
import { clearable, SearchText, text } from '../clients/text.js';
import { DownloadLink } from '../documents/schemas.js';
import {
  ActionExecutionStatus,
  AutomationModule,
  AutomationRunStatus,
  AutomationStatus,
  AutomationTiming,
  AutomationCustomFieldType,
  MatchMode,
  OffsetUnit,
  TaskPriority,
} from '../db-enums.js';

// Automations (R55 contract, for the Automation screens): the overview (KPIs, recent activity,
// quick actions), Manage Rules, the five-step rule builder (trigger, conditions, actions,
// settings, review and activate), rule templates, the logs and rule activity, log details with
// retry, and the Automation settings. Designs: docs/mockups/firm-workspace/automations/source/
// and its developer guide.
//
// An automation reuses the other modules' own APIs: it never creates a second task, message,
// appointment, document, deadline or client system, and it never bypasses a module's permissions.
// What a rule can start from and do is DATA the API serves (`GET .../catalog`): modules, events
// with their timing and condition fields, and action types with their settings, so a new event or
// action is not a new screen. A saved rule is a switch (name, category, priority, owner, status)
// plus IMMUTABLE VERSIONS (trigger, conditions, ordered actions, settings): saving a definition
// makes a new version, and a run records the version it used, so editing a rule never rewrites
// history. Every run has a stable id and every action an idempotency key, so a retry or a
// duplicate event never repeats an action that succeeded. Test / Preview is a dry run with no side
// effects. Loops (a rule that triggers itself, A and B in a cycle) are blocked before activation
// and cut at runtime by a depth limit. Logs hold ids and safe codes, never tokens or client data.
// Firm routes under /api/v1/business (`@Access('AUTOMATIONS')`): everyone with the grid's view
// reads; creating, editing, activating, testing, retrying, exporting and settings need Create,
// Edit or Manage (403 FORBIDDEN); Owner and Admin may always. Responses are plain objects;
// requests are strict. Audited with ids, versions, statuses and field names only.

const DateTime = z.iso.datetime({ offset: true });
const Page = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };
const Etag = z.string().min(1).max(100);

export const AutomationRuleId = z.uuid();
export const AutomationRuleVersionNumber = z.number().int().min(1);
export const AutomationTemplateId = z.uuid();
export const AutomationRunId = z.uuid();
/** An event code of a module's catalog: `deadline.approaching`, `invoice.overdue`. */
export const AutomationEventCode = z
  .string()
  .regex(/^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/, 'Use an event code like invoice.overdue')
  .max(80);
/** An action type code of the catalog. */
export const AutomationActionType = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'Use an action type code');

/** A firm-defined client profile field used by the custom-field trigger. */
export const AutomationCustomFieldDefinition = z.object({
  id: z.uuid(),
  key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/),
  label: z.string().min(1).max(80),
  valueType: AutomationCustomFieldType,
  archivedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type AutomationCustomFieldDefinition = z.infer<typeof AutomationCustomFieldDefinition>;

/** A firm may define at most this many client fields. */
export const MAX_AUTOMATION_CUSTOM_FIELDS = 50;

export const CreateAutomationCustomFieldRequest = z.strictObject({
  key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(80),
  valueType: AutomationCustomFieldType,
});
export type CreateAutomationCustomFieldRequest = z.input<typeof CreateAutomationCustomFieldRequest>;

// ---------- The catalog (data, from the API) ----------

export const AutomationFieldType = z.enum([
  'TEXT',
  'NUMBER',
  'MONEY',
  'DATE',
  'STATUS',
  'BOOLEAN',
  'LIST',
]);
export type AutomationFieldType = z.infer<typeof AutomationFieldType>;

/** The operators a condition can use (the API offers the valid ones for each field's type). */
export const AutomationOperator = z.enum([
  'IS',
  'IS_NOT',
  'INCLUDES',
  'EXCLUDES',
  'GREATER_THAN',
  'LESS_THAN',
  'BEFORE',
  'AFTER',
  'CONTAINS',
  'EXISTS',
  'NOT_EXISTS',
  /** AU-F23: a date on the given day (the firm's day). */
  'ON',
  /** AU-F23 Within a Period: a date in the last or the next N days, today included (firm's days). */
  'WITHIN_LAST',
  'WITHIN_NEXT',
  /** AU-F23: text that does not contain the value (an empty field does not contain it). */
  'NOT_CONTAINS',
]);
export type AutomationOperator = z.infer<typeof AutomationOperator>;

/** A field a condition can test, for one event ("Client type", "Invoice balance"). */
export const AutomationConditionField = z.object({
  field: z.string().regex(/^[a-z][a-zA-Z0-9_.]{0,79}$/),
  label: z.string(),
  type: AutomationFieldType,
  operators: z.array(AutomationOperator),
  /** A status or list field's values. */
  options: z.array(z.object({ value: z.string(), label: z.string() })),
});
export type AutomationConditionField = z.infer<typeof AutomationConditionField>;

/** An event of a module: what can start a rule ("Deadline approaching"). */
export const AutomationEvent = z.object({
  code: AutomationEventCode,
  module: AutomationModule,
  label: z.string(),
  /** A plain-language example for the trigger preview. */
  example: z.string(),
  /** The kind of record that triggers it ("deadline", "invoice"), for the logs and links. */
  recordKind: z.string(),
  /** Timing it supports: IMMEDIATE only, or before and after a date on the record, or scheduled. */
  timings: z.array(AutomationTiming),
  /**
   * AU-F04, F06: what Before and After count from, in words ("the due date", "the start time", "it
   * happens"). Only an event with a known date on its record offers Before.
   */
  anchor: z.string(),
  conditionFields: z.array(AutomationConditionField),
  /**
   * AU-F30: an external outcome (a return accepted, a filing confirmed) a member may confirm by
   * hand (Manual Event Confirmation); null for an event the firm's own records show. With
   * `integrationAvailable` false, no verified integration sends it yet.
   */
  confirmation: z.object({ integrationAvailable: z.boolean() }).nullable(),
  /**
   * False for an event about the firm itself (a team member, a connection, a firm-wide send): it
   * has no client, so only an action that needs none (`needsClient` false) fits it.
   */
  hasClient: z.boolean(),
  /**
   * Automations Review 3 R03 (#81, Dec 26): other trigger categories that list it too, such as the
   * firm's own custom triggers under Custom. A rule still keeps the event's own `module`.
   */
  alsoIn: z.array(AutomationModule).default([]),
});
export type AutomationEvent = z.infer<typeof AutomationEvent>;

/** A setting of an action ("Template", "Assignee", "Due rule"): data-driven, so the builder draws it. */
export const AutomationActionField = z.object({
  key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,59}$/),
  label: z.string(),
  type: z.enum([
    'TEXT',
    'LONG_TEXT',
    'NUMBER',
    'TOGGLE',
    'SELECT',
    'MULTI_SELECT',
    'TEMPLATE',
    'MEMBER',
    'DATE_RULE',
    /** The firm's live tags, by id (GET /business/tags): an array of up to 20. */
    'TAGS',
    /** Members of the firm, by user id: an array of up to 20 (Notify staff's recipients). */
    'MEMBERS',
    /** One of the firm's live document categories, by id (GET /business/document-categories). */
    'DOCUMENT_CATEGORY',
    /** One of the firm's intake forms with a published version, by id (GET /business/intake-forms). */
    'INTAKE_FORM',
    /** One of the firm's live task templates, by id (its choices come with the firm's catalog). */
    'TASK_TEMPLATE',
    /** One of the firm's live services, by id (its choices come with the firm's catalog). */
    'SERVICE',
    /** One of the firm's published portal resources or links, by id (with the firm's catalog). */
    'RESOURCE',
  ]),
  required: z.boolean(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })),
  /** For TEMPLATE: the kind of message template that fits (the Templates module's kinds). */
  templateKind: z.string().nullable(),
  help: z.string().nullable(),
});
export type AutomationActionField = z.infer<typeof AutomationActionField>;

/** An action type: what a rule can do, and in which module it does it. */
export const AutomationActionTypeInfo = z.object({
  type: AutomationActionType,
  module: AutomationModule,
  label: z.string(),
  description: z.string(),
  fields: z.array(AutomationActionField),
  /** Needs a connected integration (a webhook, an SMS provider), by code. */
  requiresIntegration: z.string().nullable(),
  /** Sends to a client: it respects consent, contact data, quiet hours and provider limits. */
  contactsClient: z.boolean(),
  /** Acts for the record's client (a task, a message, a tag): an event with no client can't use it. */
  needsClient: z.boolean(),
  /**
   * Acts on the event's own record of this kind (a lead's follow-up, a tax return's approval):
   * offered only on that kind's events. Absent: it acts for the client.
   */
  recordKind: z.string().nullable().optional(),
});
export type AutomationActionTypeInfo = z.infer<typeof AutomationActionTypeInfo>;

export const AutomationCatalog = z.object({
  modules: z.array(
    z.object({ module: AutomationModule, label: z.string(), destination: z.string() }),
  ),
  events: z.array(AutomationEvent),
  actions: z.array(AutomationActionTypeInfo),
  /** Approved merge fields a template or message may use. */
  /**
   * The merge fields a message or note may use. One with a `recordKind` (Automations Review 3
   * R15: an invoice's number, balance still owed, total and due date) only works on a trigger
   * about that kind of record.
   */
  variables: z.array(
    z.object({ key: z.string(), label: z.string(), recordKind: z.string().optional() }),
  ),
  /** Providers with a working firm connection, so integration triggers can be explained accurately. */
  connectedProviders: z.array(z.string()).default([]),
});
export type AutomationCatalog = z.infer<typeof AutomationCatalog>;

// ---------- A rule definition (a version's content) ----------

const ConfigValue = z.union([
  z.string().max(2_000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(200)).max(100),
  z.null(),
]);

/** AU-F30: where a confirmable event's outcome may come from. */
export const AutomationEventSource = z.enum(['INTEGRATION_VERIFIED', 'MANUAL', 'EITHER']);
export type AutomationEventSource = z.infer<typeof AutomationEventSource>;

/** Maximum business-day offset accepted by automation trigger definitions. */
export const MAX_BUSINESS_DAY_OFFSET = 260;

/** Step 1: what starts the rule. BEFORE and AFTER need an offset; IMMEDIATE and SCHEDULED have none. */
export const AutomationTrigger = z
  .strictObject({
    module: AutomationModule,
    event: AutomationEventCode,
    timing: AutomationTiming.optional().default('IMMEDIATE'),
    offsetValue: z.number().int().min(0).max(100_000).nullable().optional(),
    offsetUnit: OffsetUnit.nullable().optional(),
    /**
     * AU-F30, a confirmable event only: where the outcome comes from. Left out or null (a view
     * sent back, as Duplicate and template export do): Manual confirmation for a confirmable
     * event, none for any other. INTEGRATION_VERIFIED waits for a verified integration event.
     */
    source: AutomationEventSource.nullable().optional(),
    /**
     * Automations Review 3 R03, "On a date you choose" (`client.on_date`) only: the firm's day
     * (YYYY-MM-DD) the rule runs on, once for each client that matches its conditions.
     */
    onDate: z.iso.date().nullable().optional(),
  })
  .superRefine((t, ctx) => {
    const offset = t.timing === 'BEFORE' || t.timing === 'AFTER';
    if (offset && (t.offsetValue == null || t.offsetUnit == null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['offsetValue'],
        message: 'Enter how long before or after',
      });
    }
    if (!offset && (t.offsetValue != null || t.offsetUnit != null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['offsetValue'],
        message: 'An immediate or scheduled rule has no offset',
      });
    }
    if (
      t.offsetUnit === 'BUSINESS_DAY' &&
      t.offsetValue != null &&
      t.offsetValue > MAX_BUSINESS_DAY_OFFSET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['offsetValue'],
        message: `Use at most ${MAX_BUSINESS_DAY_OFFSET} business days`,
      });
    }
  });
export type AutomationTrigger = z.input<typeof AutomationTrigger>;

/** Step 2: a condition. `value` is absent for EXISTS and NOT_EXISTS; a list for INCLUDES and EXCLUDES. */
export const AutomationCondition = z.strictObject({
  field: z.string().regex(/^[a-z][a-zA-Z0-9_.]{0,79}$/),
  operator: AutomationOperator,
  value: z
    .union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(100)])
    .optional(),
});
export type AutomationCondition = z.input<typeof AutomationCondition>;

/** Automations Review 3 R21: how a delay was entered. */
export const AutomationDelayUnit = z.enum(['MINUTES', 'HOURS', 'DAYS', 'BUSINESS_DAYS']);
export type AutomationDelayUnit = z.infer<typeof AutomationDelayUnit>;
/** R21: where a delay counts from. */
export const AutomationDelayFrom = z.enum(['TRIGGER', 'PREVIOUS_ACTION']);
export type AutomationDelayFrom = z.infer<typeof AutomationDelayFrom>;

/**
 * Step 3: an action. `id` is its key inside the version (an idempotency key is built from the
 * rule, the record, the occurrence and this id). `delayMinutes` waits before it runs (a Delay / Wait
 * step is this). `config` holds the action type's settings from the catalog (a message template
 * id, an assignee, a due rule); a branch's conditions are `config.branch`. An action that depends
 * on an earlier one names it in `dependsOn`: it waits, and is skipped if that one fails.
 */
export const AutomationAction = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
  type: AutomationActionType,
  config: z.record(z.string().max(60), ConfigValue).optional().default({}),
  delayMinutes: z.number().int().min(0).max(525_600).optional().default(0),
  /**
   * Automations Review 3 R20, R21: the unit the delay was entered in. BUSINESS_DAYS counts the
   * firm's open days (its zone, its hours, its closed days); `delayMinutes` is then the days times
   * 1,440. Left out: the delay is plain time.
   */
  delayUnit: AutomationDelayUnit.optional(),
  /** R21: whether the delay counts from the trigger (default) or from when the previous action finished. */
  delayFrom: AutomationDelayFrom.optional(),
  dependsOn: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,39}$/)
    .nullable()
    .optional(),
  /**
   * AU-F26 Conditional branch: the action runs only if these hold for the record when its turn
   * comes (the event's own fields, all of them); otherwise it is skipped, and so are the actions
   * that depend on it.
   */
  onlyIf: z.array(AutomationCondition).max(10).optional(),
});
export type AutomationAction = z.input<typeof AutomationAction>;

/** Step 4: the rule's operational settings (the definition's, versioned with it). */
export const AutomationRuleSettings = z.strictObject({
  /** Do not run twice for the same record and occurrence within this many days; 0 turns it off. */
  preventDuplicatesDays: z.number().int().min(0).max(365).optional(),
  /** Log every run and action. Required in production: the API keeps it on. */
  logAll: z.boolean().optional().default(true),
  /** Tell these people when a run fails. */
  notifyOnFailureUserIds: z.array(z.uuid()).max(20).optional().default([]),
  addToCalendar: z.boolean().optional().default(false),
  /** No client message between these times in the firm's time zone. */
  quietHours: z
    .strictObject({
      start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    })
    .nullable()
    .optional(),
  /** Stop and alert when a run would act on more than this many records. */
  safetyThreshold: z.number().int().min(1).max(100_000).nullable().optional(),
  /** R11: null inherits the firm's missed-run policy. */
  missedRunPolicy: z.enum(['RUN_ONCE', 'SKIP', 'REPLAY_WINDOW']).nullable().optional(),
  missedRunWindowDays: z.number().int().min(1).max(90).nullable().optional(),
});
export type AutomationRuleSettings = z.input<typeof AutomationRuleSettings>;

/** The content of a version: trigger, conditions, ordered actions and settings. */
export const AutomationDefinition = z
  .strictObject({
    trigger: AutomationTrigger,
    matchMode: MatchMode.optional().default('ALL'),
    conditions: z.array(AutomationCondition).max(20).optional().default([]),
    actions: z.array(AutomationAction).min(1).max(20),
    settings: AutomationRuleSettings.optional().default({
      logAll: true,
      notifyOnFailureUserIds: [],
      addToCalendar: false,
    }),
  })
  .superRefine((d, ctx) => {
    const ids = d.actions.map((a) => a.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['actions'], message: 'Each action needs its own id' });
    }
    for (const [i, a] of d.actions.entries()) {
      if (a.dependsOn != null && ids.indexOf(a.dependsOn) >= i) {
        ctx.addIssue({
          code: 'custom',
          path: ['actions', i, 'dependsOn'],
          message: 'An action can depend only on an earlier one',
        });
      }
    }
  });
export type AutomationDefinition = z.input<typeof AutomationDefinition>;

/** A definition as returned (resolved). */
export const AutomationDefinitionView = z.object({
  trigger: z.object({
    module: AutomationModule,
    event: AutomationEventCode,
    timing: AutomationTiming,
    offsetValue: z.number().int().nullable(),
    offsetUnit: OffsetUnit.nullable(),
    /** AU-F30: a confirmable event's source; null for any other event. */
    source: AutomationEventSource.nullable(),
    /** Automations Review 3 R03: the day an "On a date you choose" rule runs; null otherwise. */
    onDate: z.string().nullable().optional(),
  }),
  matchMode: MatchMode,
  conditions: z.array(
    z.object({
      field: z.string(),
      operator: AutomationOperator,
      value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).nullable(),
    }),
  ),
  actions: z.array(
    z.object({
      id: z.string(),
      type: AutomationActionType,
      config: z.record(z.string(), ConfigValue),
      delayMinutes: z.number().int(),
      /** R20, R21: absent on a rule saved before (plain time, from the trigger). */
      delayUnit: AutomationDelayUnit.optional(),
      delayFrom: AutomationDelayFrom.optional(),
      dependsOn: z.string().nullable(),
      /** AU-F26 Conditional branch: the action's own conditions (absent: it always runs). */
      onlyIf: z
        .array(
          z.object({
            field: z.string(),
            operator: AutomationOperator,
            value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
          }),
        )
        .optional(),
    }),
  ),
  settings: z.object({
    preventDuplicatesDays: z.number().int(),
    logAll: z.boolean(),
    notifyOnFailureUserIds: z.array(z.uuid()),
    addToCalendar: z.boolean(),
    quietHours: z.object({ start: z.string(), end: z.string() }).nullable(),
    safetyThreshold: z.number().int().nullable(),
    missedRunPolicy: z.enum(['RUN_ONCE', 'SKIP', 'REPLAY_WINDOW']).nullable(),
    missedRunWindowDays: z.number().int().min(1).max(90).nullable(),
  }),
});
export type AutomationDefinitionView = z.infer<typeof AutomationDefinitionView>;

// ---------- Overview ----------

export const AutomationKpi = z.object({
  value: z.number().int(),
  deltaPercent: z.number().nullable(),
  comparedTo: z.string().nullable(),
});
export type AutomationKpi = z.infer<typeof AutomationKpi>;

/** One line of Recent Activity and a row of the log table. */
export const AutomationRunRow = z.object({
  id: AutomationRunId,
  rule: z.object({ id: AutomationRuleId, name: z.string() }),
  ruleVersion: z.number().int(),
  /** "Deadline approaching": the trigger in words. */
  trigger: z.string(),
  triggerModule: AutomationModule,
  client: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  recordKind: z.string().nullable(),
  recordId: z.uuid().nullable(),
  status: AutomationRunStatus,
  dryRun: z.boolean(),
  actionCount: z.number().int(),
  actionsSucceeded: z.number().int(),
  actionsFailed: z.number().int(),
  durationMs: z.number().int().nullable(),
  startedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type AutomationRunRow = z.infer<typeof AutomationRunRow>;

/**
 * GET /business/automations/overview: Frame 1. `tasksCreated` and `clientNotifications` count the
 * successful actions of those kinds in the last 30 days; `timeSavedMinutes` is the actions times
 * the firm's minutes-per-action setting (an estimate, labelled so). Health is OK when no run failed
 * in the last 24 hours and no rule needs attention.
 */
export const AutomationOverview = z.object({
  activeRules: AutomationKpi,
  tasksCreated: AutomationKpi,
  clientNotifications: AutomationKpi,
  timeSavedMinutes: AutomationKpi,
  health: z.object({
    status: z.enum(['HEALTHY', 'ATTENTION', 'FAILING']),
    failedRuns24h: z.number().int(),
    rulesNeedingAttention: z.number().int(),
    pendingRuns: z.number().int(),
    /**
     * Automations Review 3 R23: the system itself, apart from single runs. BEHIND (actions due
     * over 15 minutes ago still waiting: the scheduler stopped or fell behind) and PAUSED (the
     * firm's emergency pause) are urgent. Each says what is affected and what to do next.
     */
    system: z.object({
      status: z.enum(['OK', 'PAUSED', 'BEHIND']),
      affected: z.string().nullable(),
      nextStep: z.string().nullable(),
      since: DateTime.nullable(),
    }),
    /** R23: the latest failed or partial runs in 24 hours, each opening its own log. */
    failures: z
      .array(
        z.object({
          runId: z.uuid(),
          ruleName: z.string(),
          status: z.enum(['FAILED', 'PARTIAL_SUCCESS']),
          affected: z.string(),
          nextStep: z.string(),
          at: DateTime,
        }),
      )
      .max(5),
  }),
  recent: z.array(AutomationRunRow).max(10),
  canCreate: z.boolean(),
  canManage: z.boolean(),
  /** Tasks A4: only the Owner and Admins create, change or turn task automations on and off. */
  canManageTasks: z.boolean(),
});
export type AutomationOverview = z.infer<typeof AutomationOverview>;

/**
 * GET /business/automations/rules/{id}/explain (Automations Review 3 R28): why the rule did or
 * didn't act for one client or one record, as the engine decides it. One of the two, or neither
 * for the rule's own state (active, paused, the firm's pause) only.
 */
export const AutomationExplainQuery = z
  .strictObject({ clientId: z.uuid().optional(), recordId: z.uuid().optional() })
  .refine((q) => !(q.clientId && q.recordId), 'Choose a client or a record, not both');
export type AutomationExplainQuery = z.input<typeof AutomationExplainQuery>;

export const AutomationExplanation = z.object({
  outcome: z.enum([
    'RAN',
    'ACTION_FAILED',
    'SKIPPED',
    'IN_PROGRESS',
    'RULE_NOT_ACTIVE',
    'FIRM_PAUSED',
    'WAITING_FOR_EVENT',
    'CONDITIONS_NOT_MET',
    'DUE_NEXT_CHECK',
  ]),
  /** One plain sentence for the person. */
  message: z.string(),
  /** The conditions that did not hold, in words (CONDITIONS_NOT_MET). */
  failedConditions: z.array(z.string()),
  /** The run to open in the log (RAN, ACTION_FAILED, SKIPPED, IN_PROGRESS). */
  runId: z.uuid().nullable(),
  /** The event the rule waits for, in words. */
  trigger: z.string(),
  /** Changes before this never start the rule: its live version began then. */
  since: DateTime.nullable(),
});
export type AutomationExplanation = z.infer<typeof AutomationExplanation>;

// ---------- Rules ----------

export const AutomationRuleRow = z.object({
  id: AutomationRuleId,
  name: z.string(),
  description: z.string().nullable(),
  category: AutomationModule,
  priority: TaskPriority,
  status: AutomationStatus,
  owner: MemberRef.nullable(),
  /** The trigger in words ("When a deadline is approaching, 7 days before"). */
  triggerSummary: z.string(),
  /** The conditions in words ("Applies to: Individual clients, state is GA"). */
  appliesTo: z.string(),
  /** The actions in order ("Create task, send email"). */
  actionsSummary: z.string(),
  currentVersion: z.number().int().nullable(),
  lastRunAt: DateTime.nullable(),
  lastRunStatus: AutomationRunStatus.nullable(),
  expiresOn: CalendarDate.nullable(),
  /** The rule needs attention: an inactive integration, a missing template, an expired date. */
  needsAttention: z.boolean(),
  archived: z.boolean(),
  updatedAt: DateTime,
});
export type AutomationRuleRow = z.infer<typeof AutomationRuleRow>;

export const AutomationVersionRow = z.object({
  version: z.number().int(),
  createdBy: MemberRef.nullable(),
  createdAt: DateTime,
  runCount: z.number().int(),
});
export type AutomationVersionRow = z.infer<typeof AutomationVersionRow>;

export const AutomationRuleDetail = AutomationRuleRow.extend({
  /** The version new runs use; null for a draft with no version. */
  definition: AutomationDefinitionView.nullable(),
  versions: z.array(AutomationVersionRow),
  stats: z.object({
    runs: z.number().int(),
    succeeded: z.number().int(),
    failed: z.number().int(),
    skipped: z.number().int(),
  }),
  /** Why the rule cannot be activated yet (the Review step's warnings that block). */
  activationBlockers: z.array(z.string()),
  createdAt: DateTime,
  canEdit: z.boolean(),
  canActivate: z.boolean(),
  /** Send it back on a change: 409 SAVE_CONFLICT when someone saved after it was loaded. */
  etag: z.string(),
});
export type AutomationRuleDetail = z.infer<typeof AutomationRuleDetail>;

/** One historical version, exactly as it ran. */
export const AutomationVersionDetail = AutomationVersionRow.extend({
  definition: AutomationDefinitionView,
});
export type AutomationVersionDetail = z.infer<typeof AutomationVersionDetail>;

export const AutomationRulesQuery = z.strictObject({
  search: SearchText.optional(),
  status: AutomationStatus.optional(),
  category: AutomationModule.optional(),
  ownerUserId: z.uuid().optional(),
  needsAttention: z.union([z.boolean(), z.stringbool()]).optional(),
  includeArchived: z.union([z.boolean(), z.stringbool()]).optional(),
  sort: z.enum(['name', 'status', 'lastRun', 'updated']).optional().default('updated'),
  direction: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type AutomationRulesQuery = z.input<typeof AutomationRulesQuery>;
export const AutomationRulePage = z.object({ items: z.array(AutomationRuleRow).max(100), ...Page });
export type AutomationRulePage = z.infer<typeof AutomationRulePage>;

const RuleMeta = {
  name: text(120),
  description: clearable(text(1_000, 'many')),
  /** The rule's own category (usually the trigger's module). */
  category: AutomationModule,
  priority: TaskPriority.optional().default('MEDIUM'),
  /** An Owner or Admin who is responsible for the rule (a member of the firm). */
  ownerUserId: z.uuid().nullable().optional(),
  /** Deactivates the rule on this date. */
  expiresOn: CalendarDate.nullable().optional(),
};

/**
 * POST /business/automations/rules (Save Draft, or Save & Activate): names are unique among live
 * rules ignoring case (409 DUPLICATE_NAME). A DRAFT may be incomplete; `activate: true` validates
 * everything (409 NOT_READY with the blockers: a missing template, an inactive integration, a
 * loop) and needs the Activate capability. Version 1 is made from `definition`.
 */
export const CreateAutomationRuleRequest = z.strictObject({
  ...RuleMeta,
  definition: AutomationDefinition,
  activate: z.boolean().optional().default(false),
});
export type CreateAutomationRuleRequest = z.input<typeof CreateAutomationRuleRequest>;

/** PATCH .../rules/{id}: the name, description, category, priority, owner or expiry; not the definition. `etag` guards it. */
export const UpdateAutomationRuleRequest = z
  .strictObject({
    name: RuleMeta.name.optional(),
    description: RuleMeta.description,
    category: RuleMeta.category.optional(),
    priority: TaskPriority.optional(),
    ownerUserId: RuleMeta.ownerUserId,
    expiresOn: RuleMeta.expiresOn,
    etag: Etag,
  })
  .refine(
    (o) => Object.keys(o).filter((k) => k !== 'etag').length > 0,
    'Change at least one field',
  );
export type UpdateAutomationRuleRequest = z.input<typeof UpdateAutomationRuleRequest>;

/**
 * PUT .../rules/{id}/definition: saves a NEW VERSION (versions are never changed). Runs already
 * pending keep the version they were made for; new runs use this one once it is the current
 * version. An ACTIVE rule's new version is validated as for activation. `etag` guards it.
 */
export const SaveAutomationDefinitionRequest = z.strictObject({
  definition: AutomationDefinition,
  etag: Etag,
});
export type SaveAutomationDefinitionRequest = z.input<typeof SaveAutomationDefinitionRequest>;

/**
 * POST .../rules/{id}/activate and .../pause (the status toggle). Deactivating stops new runs and
 * `scheduledActions` says what happens to actions already waiting: `CANCEL` them (SKIPPED), or
 * `HOLD` them (the default): they stay waiting, never run while the rule is paused, and run when it
 * is turned on again. Both are audited. Archiving a rule cancels its waiting actions.
 */
export const ActivateAutomationRuleRequest = z.strictObject({ etag: Etag.optional() });
export type ActivateAutomationRuleRequest = z.input<typeof ActivateAutomationRuleRequest>;
export const PauseAutomationRuleRequest = z.strictObject({
  scheduledActions: z.enum(['CANCEL', 'HOLD']).optional().default('HOLD'),
  etag: Etag.optional(),
});
export type PauseAutomationRuleRequest = z.input<typeof PauseAutomationRuleRequest>;

// ---------- Validate, preview and test ----------

/** What a check found: BLOCK stops activation, WARN lets it through after a look. */
export const AutomationCheck = z.object({
  code: z.enum([
    'MISSING_TRIGGER',
    'MISSING_ACTION',
    'MISSING_TEMPLATE',
    'INACTIVE_INTEGRATION',
    'MISSING_PERMISSION',
    'NO_MATCHES',
    'BAD_CONTACT_DATA',
    'LOOP_RISK',
    'DEPTH_EXCEEDED',
    'HIGH_VOLUME',
    'INVALID_CONDITION',
    'INVALID_ACTION_CONFIG',
    'EXPIRED',
  ]),
  severity: z.enum(['BLOCK', 'WARN']),
  message: z.string(),
  /** The part of the definition it is about (`actions.1.config.templateId`). */
  path: z.string().nullable(),
});
export type AutomationCheck = z.infer<typeof AutomationCheck>;

/**
 * POST .../rules/validate (the Review step) and POST .../rules/{id}/test (Test / Preview): a dry
 * run. Nothing is created, sent or changed, and nothing is logged as a production run. The answer
 * has the matching count and a sample, the actions that would run in order, and the checks.
 * `definition` previews an unsaved one; `ruleId` and `version` a saved one.
 */
export const PreviewAutomationRequest = z.strictObject({
  definition: AutomationDefinition,
  /** The sample size (default 10). */
  sample: z.number().int().min(0).max(25).optional().default(10),
});
export type PreviewAutomationRequest = z.input<typeof PreviewAutomationRequest>;
/**
 * POST .../rules/matches (AU-F21, the Conditions step): how many records the trigger and its
 * conditions match right now, with a short sample, before any action is chosen. A count only:
 * nothing is created, sent or logged. Create, Edit or Manage (403 otherwise).
 */
export const MatchAutomationRequest = z.strictObject({
  trigger: AutomationTrigger,
  matchMode: MatchMode.optional().default('ALL'),
  conditions: z.array(AutomationCondition).max(20).optional().default([]),
  sample: z.number().int().min(0).max(10).optional().default(5),
});
export type MatchAutomationRequest = z.input<typeof MatchAutomationRequest>;

export const TestAutomationRuleRequest = z.strictObject({
  version: AutomationRuleVersionNumber.optional(),
  sample: z.number().int().min(0).max(25).optional().default(10),
});
export type TestAutomationRuleRequest = z.input<typeof TestAutomationRuleRequest>;

/** AU-F21: the records a trigger and its conditions match now (ids and labels the caller may see). */
export const AutomationMatches = z.object({
  matchCount: z.number().int(),
  sample: z.array(
    z.object({
      recordKind: z.string(),
      recordId: z.uuid(),
      label: z.string(),
      client: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    }),
  ),
});
export type AutomationMatches = z.infer<typeof AutomationMatches>;

export const AutomationPreview = z.object({
  /** The trigger in words, with the example. */
  triggerPreview: z.string(),
  matchCount: z.number().int(),
  /** The records the rule would act on now (ids and labels the caller may see). */
  sample: z.array(
    z.object({
      recordKind: z.string(),
      recordId: z.uuid(),
      label: z.string(),
      client: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    }),
  ),
  plannedActions: z.array(
    z.object({
      id: z.string(),
      type: AutomationActionType,
      label: z.string(),
      delayMinutes: z.number().int(),
      summary: z.string(),
    }),
  ),
  /** Templates and integrations the rule uses, for the Review step. */
  templates: z.array(
    z.object({ id: z.uuid(), name: z.string(), kind: z.string(), active: z.boolean() }),
  ),
  integrations: z.array(
    z.object({ provider: z.string(), name: z.string(), connected: z.boolean() }),
  ),
  checks: z.array(AutomationCheck),
  /** True when nothing blocks activation. */
  canActivate: z.boolean(),
});
export type AutomationPreview = z.infer<typeof AutomationPreview>;

// ---------- Templates ----------

export const AutomationTemplateRow = z.object({
  id: AutomationTemplateId,
  name: z.string(),
  description: z.string().nullable(),
  category: AutomationModule,
  /** One of the firm's installed starter templates ("Popular Automation Templates"). */
  starter: z.boolean(),
  requiredIntegrations: z.array(z.string()),
  /**
   * The required integrations that are not connected: the provider's code and its name as
   * Integrations shows it ("QuickBooks Online"), which the screens name (#81, Dec 26).
   */
  integrationsMissing: z.array(z.object({ provider: z.string(), name: z.string() })),
  triggerSummary: z.string(),
  actionsSummary: z.string(),
  archived: z.boolean(),
  updatedAt: DateTime,
});
export type AutomationTemplateRow = z.infer<typeof AutomationTemplateRow>;
export const AutomationTemplateDetail = AutomationTemplateRow.extend({
  definition: AutomationDefinitionView,
  createdBy: MemberRef.nullable(),
});
export type AutomationTemplateDetail = z.infer<typeof AutomationTemplateDetail>;

export const AutomationTemplatesQuery = z.strictObject({
  search: SearchText.optional(),
  category: AutomationModule.optional(),
  includeArchived: z.union([z.boolean(), z.stringbool()]).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type AutomationTemplatesQuery = z.input<typeof AutomationTemplatesQuery>;
export const AutomationTemplatePage = z.object({
  items: z.array(AutomationTemplateRow).max(100),
  ...Page,
});
export type AutomationTemplatePage = z.infer<typeof AutomationTemplatePage>;

/**
 * POST .../automation-templates (Save as Template, or from a rule: `ruleId`): the configuration
 * with merge variables, never client data, a secret or a token (the API removes any value that
 * looks like one and refuses a definition that names a record id).
 */
export const CreateAutomationTemplateRequest = z.strictObject({
  name: text(120),
  description: clearable(text(1_000, 'many')),
  category: AutomationModule,
  definition: AutomationDefinition,
  requiredIntegrations: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
    .max(20)
    .optional()
    .default([]),
});
export type CreateAutomationTemplateRequest = z.input<typeof CreateAutomationTemplateRequest>;
export const SaveRuleAsTemplateRequest = z.strictObject({
  name: text(120),
  description: clearable(text(1_000, 'many')),
});
export type SaveRuleAsTemplateRequest = z.input<typeof SaveRuleAsTemplateRequest>;
export const UpdateAutomationTemplateRequest = z
  .strictObject({
    name: text(120).optional(),
    description: clearable(text(1_000, 'many')),
    category: AutomationModule.optional(),
    definition: AutomationDefinition.optional(),
    requiredIntegrations: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
      .max(20)
      .optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Change at least one field');
export type UpdateAutomationTemplateRequest = z.input<typeof UpdateAutomationTemplateRequest>;

/** POST .../automation-templates/import: a template exported from another firm; schema, version and permissions are validated. */
export const ImportAutomationTemplateRequest = z.strictObject({
  format: z.literal('firmivra.automation-template'),
  schemaVersion: z.literal(1),
  template: CreateAutomationTemplateRequest,
});
export type ImportAutomationTemplateRequest = z.input<typeof ImportAutomationTemplateRequest>;
export const AutomationTemplateExport = ImportAutomationTemplateRequest;

/** POST .../automation-templates/{id}/use: makes a DRAFT rule for review (never active); the name defaults to the template's. */
export const UseAutomationTemplateRequest = z.strictObject({ name: text(120).optional() });
export type UseAutomationTemplateRequest = z.input<typeof UseAutomationTemplateRequest>;

export const AutomationStartersResult = z.object({
  available: z.number().int(),
  installed: z.number().int(),
  alreadyThere: z.number().int(),
});
export type AutomationStartersResult = z.infer<typeof AutomationStartersResult>;

// ---------- Logs and run details ----------

/** GET .../runs/summary and the list: Frame 3. */
export const AutomationRunsQuery = z.strictObject({
  tab: z.enum(['all', 'success', 'failed', 'skipped', 'pending']).optional().default('all'),
  from: CalendarDate.optional(),
  to: CalendarDate.optional(),
  ruleId: AutomationRuleId.optional(),
  module: AutomationModule.optional(),
  clientId: z.uuid().optional(),
  dryRun: z.union([z.boolean(), z.stringbool()]).optional(),
  search: SearchText.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type AutomationRunsQuery = z.input<typeof AutomationRunsQuery>;
export const AutomationRunPage = z.object({ items: z.array(AutomationRunRow).max(100), ...Page });
export type AutomationRunPage = z.infer<typeof AutomationRunPage>;

export const AutomationRunsSummary = z.object({
  total: z.number().int(),
  success: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  pending: z.number().int(),
});
export type AutomationRunsSummary = z.infer<typeof AutomationRunsSummary>;

/** One action of a run (the Action Log). `detail` is a safe sentence, never data. */
export const AutomationActionLog = z.object({
  actionKey: z.string(),
  position: z.number().int(),
  type: AutomationActionType,
  label: z.string(),
  status: ActionExecutionStatus,
  attempts: z.number().int(),
  retryable: z.boolean(),
  errorCode: z.string().nullable(),
  detail: z.string().nullable(),
  scheduledFor: DateTime.nullable(),
  /** What it made, by kind and id ("task", "message"), when the caller may open it. */
  result: z.object({ kind: z.string(), id: z.uuid() }).nullable(),
  startedAt: DateTime.nullable(),
  finishedAt: DateTime.nullable(),
});
export type AutomationActionLog = z.infer<typeof AutomationActionLog>;

/** Log Details: run information, the error panel, the action log, the rule snapshot and related records. */
export const AutomationRunDetail = AutomationRunRow.extend({
  sourceEventKey: z.string(),
  correlationId: z.uuid(),
  depth: z.number().int(),
  parentRunId: AutomationRunId.nullable(),
  finishedAt: DateTime.nullable(),
  error: z
    .object({ code: z.string(), message: z.string(), remediation: z.string().nullable() })
    .nullable(),
  actions: z.array(AutomationActionLog),
  /** The rule's definition as this run used it; later edits never change it. */
  ruleSnapshot: AutomationDefinitionView,
  /** The current version differs from the one this run used. */
  ruleChanged: z.boolean(),
  related: z.array(z.object({ kind: z.string(), id: z.uuid(), label: z.string() })),
  rerun: z.object({
    count: z.number().int(),
    lastAt: DateTime.nullable(),
    lastBy: MemberRef.nullable(),
    lastReason: z.string().nullable(),
  }),
  /** Which actions a re-run would retry (failed and retryable only). */
  retryableActionKeys: z.array(z.string()),
  canRerun: z.boolean(),
});
export type AutomationRunDetail = z.infer<typeof AutomationRunDetail>;

/**
 * POST .../runs/{id}/rerun: retries the FAILED, retryable actions of this run only (a task that
 * was made is never made again). Needs the Retry capability and a reason (audited). If the rule
 * changed since, `confirmRuleChanged` is required; if the condition no longer matches the run is
 * SKIPPED unless `force` (Automation Admin). An inactive integration pauses retries (409
 * INTEGRATION_INACTIVE); an invalid contact is a non-retryable failure.
 */
export const RerunAutomationRequest = z.strictObject({
  reason: text(500, 'many'),
  actionKeys: z
    .array(z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/))
    .min(1)
    .max(20)
    .optional(),
  confirmRuleChanged: z.boolean().optional().default(false),
  force: z.boolean().optional().default(false),
});
export type RerunAutomationRequest = z.input<typeof RerunAutomationRequest>;

/**
 * POST .../runs/export (Export Logs): CSV of the filtered runs with ids and safe columns only (no
 * client names beyond the id unless the caller may see clients), up to 50,000 rows (422-style
 * `TOO_MANY_ROWS` otherwise: narrow the filter). Needs the Export capability; the export is audited.
 */
export const ExportAutomationLogsRequest = z.strictObject({
  filter: AutomationRunsQuery.omit({ page: true, pageSize: true }),
  /** Automations Review 3 R25: CSV or PDF, with the same rows and the chosen filters. */
  format: z.enum(['CSV', 'PDF']).optional().default('CSV'),
});
export type ExportAutomationLogsRequest = z.input<typeof ExportAutomationLogsRequest>;
export const AutomationLogExport = DownloadLink.extend({
  rowCount: z.number().int(),
  fileName: z.string(),
});
export type AutomationLogExport = z.infer<typeof AutomationLogExport>;

// ---------- Settings ----------

/** Automations Review 3 R26: how long run logs are kept, in days (the database's own range). */
export const LOG_RETENTION_DAYS = { min: 90, max: 3_650 } as const;

/**
 * GET and PUT /business/automations/settings: quiet hours for client messages, the default
 * duplicate window, the loop depth, the default safety threshold, who is told when a rule fails,
 * the minutes each action counts as saving (the Time Saved figure) and how long logs are kept.
 * Automation Admin changes them; a new default applies to new rules only.
 */
export const AutomationSettingsView = z.object({
  quietHours: z.object({ start: z.string(), end: z.string() }).nullable(),
  defaultDedupeDays: z.number().int(),
  maxDepth: z.number().int(),
  safetyThreshold: z.number().int(),
  failureAlertUsers: z.array(MemberRef),
  minutesSavedPerAction: z.number().int(),
  logRetentionDays: z.number().int(),
  timezone: z.string(),
  /** AU-F29: members may confirm external outcomes by hand. Off until an Owner or Admin turns it on. */
  manualConfirmationEnabled: z.boolean(),
  /** R11: what to do with runs that became due while the firm could not scan. */
  missedRunPolicy: z.enum(['RUN_ONCE', 'SKIP', 'REPLAY_WINDOW']),
  missedRunWindowDays: z.number().int().min(1).max(90),
  /** R12: how two rules that target the same record are resolved. */
  conflictPolicy: z.enum(['PRIORITY_THEN_OLDEST', 'SKIP_BOTH']),
  /** R13: a firm-wide automation pause. */
  pausedAt: DateTime.nullable(),
  pausedBy: MemberRef.nullable(),
  updatedAt: DateTime.nullable(),
  /**
   * Automations Review 3 R20: the calendar a delay in business days counts on, as the engine
   * reads it, in the firm's time zone: Monday to Friday (weekday 1 to 5) with the firm's opening
   * hours, and the coming days the firm calendar closes the whole firm (its holidays), as days.
   */
  businessDays: z.object({
    hours: z.array(
      z.object({
        weekday: z.number().int().min(1).max(5),
        opensAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        closesAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      }),
    ),
    closedDays: z.array(z.iso.date()).max(12),
  }),
});
export type AutomationSettingsView = z.infer<typeof AutomationSettingsView>;
export const SaveAutomationSettingsRequest = z
  .strictObject({
    quietHours: z
      .strictObject({
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .nullable()
      .optional(),
    defaultDedupeDays: z.number().int().min(0).max(365).optional(),
    maxDepth: z.number().int().min(1).max(10).optional(),
    safetyThreshold: z.number().int().min(1).max(100_000).optional(),
    failureAlertUserIds: z.array(z.uuid()).max(20).optional(),
    minutesSavedPerAction: z.number().int().min(0).max(240).optional(),
    /**
     * Automations Review 3 R26: the database keeps 90 to 3,650 days, so the form, this check and
     * the API all use that range (a shorter or longer one needs the database check changed first).
     */
    logRetentionDays: z
      .number()
      .int()
      .min(LOG_RETENTION_DAYS.min, 'Keep logs between 90 and 3,650 days')
      .max(LOG_RETENTION_DAYS.max, 'Keep logs between 90 and 3,650 days')
      .optional(),
    /** AU-F29: Owner or Admin only (403 otherwise). */
    manualConfirmationEnabled: z.boolean().optional(),
    /** R11/R12: Owner or Admin only. */
    missedRunPolicy: z.enum(['RUN_ONCE', 'SKIP', 'REPLAY_WINDOW']).optional(),
    missedRunWindowDays: z.number().int().min(1).max(90).optional(),
    conflictPolicy: z.enum(['PRIORITY_THEN_OLDEST', 'SKIP_BOTH']).optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Change at least one field');
export type SaveAutomationSettingsRequest = z.input<typeof SaveAutomationSettingsRequest>;

/** R13: the Owner/Admin chooses what happens to actions due during the firm-wide pause. */
export const ResumeAutomationsRequest = z.strictObject({
  backlog: z.enum(['RUN_NOW', 'SKIP_DUE']),
});
export type ResumeAutomationsRequest = z.input<typeof ResumeAutomationsRequest>;

// ---------- Manual Event Confirmation (AU-F31 to F33) ----------

/**
 * POST /business/automations/confirmations: a member reports one known external outcome (a return
 * accepted, a filing confirmed) for one record and occurrence. Only while Manual Event
 * Confirmation is on (409 MANUAL_CONFIRMATION_OFF); an Owner or Admin, or a member with that
 * module's manage right. One per occurrence (409 ALREADY_CONFIRMED); never in bulk. It records the
 * fact only: nothing is filed, submitted, charged or changed on the record.
 */
export const ConfirmAutomationEventRequest = z.strictObject({
  /** A confirmable event of the catalog (`confirmation` not null). */
  event: AutomationEventCode,
  /** The record the outcome is about (a tax return, a payroll run, a deadline). */
  recordId: z.uuid(),
  /** What makes this occurrence: a tax year, a period, a filing date ("2025", "2026-04-15"). */
  occurrence: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,59}$/, 'Use up to 60 letters, digits or - . _ : /'),
  /** The known outcome's safe reference (an acknowledgment number); never credentials. */
  reference: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().min(1).max(500).optional(),
  /** A document of the record's client, as evidence. */
  evidenceDocumentId: z.uuid().optional(),
});
export type ConfirmAutomationEventRequest = z.input<typeof ConfirmAutomationEventRequest>;

/** One confirmation: who confirmed what and when, and any provider evidence that came later. */
export const AutomationEventConfirmation = z.object({
  id: z.uuid(),
  event: AutomationEventCode,
  eventLabel: z.string(),
  recordKind: z.string(),
  recordId: z.uuid(),
  occurrence: z.string(),
  client: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  confirmedBy: MemberRef,
  confirmedAt: DateTime,
  reference: z.string().nullable(),
  note: z.string().nullable(),
  evidenceDocumentId: z.uuid().nullable(),
  /**
   * "Manually confirmed", never relabelled as provider evidence; this is added beside it. The
   * provider's code, and its name as Integrations shows it ("QuickBooks Online", #81 Dec 26).
   */
  providerEvidence: z
    .object({
      verifiedAt: DateTime,
      provider: z.string(),
      providerName: z.string(),
      reference: z.string(),
    })
    .nullable(),
});
export type AutomationEventConfirmation = z.infer<typeof AutomationEventConfirmation>;

/**
 * GET /business/automations/confirmations?recordId=: newest first, at most 100 (the Automations
 * screen's Confirmed Events, #81 Dec 26). The legacy Staff role sees only its assigned clients'.
 */
export const AutomationConfirmationsQuery = z.strictObject({ recordId: z.uuid().optional() });
export type AutomationConfirmationsQuery = z.input<typeof AutomationConfirmationsQuery>;
export const AutomationConfirmationList = z.object({ items: z.array(AutomationEventConfirmation) });
export type AutomationConfirmationList = z.infer<typeof AutomationConfirmationList>;

// ---------- Errors ----------

export const AutomationErrorCode = z.enum([
  /** 409: a live rule has this name. */
  'DUPLICATE_NAME',
  /** 409: someone saved after it was loaded. */
  'SAVE_CONFLICT',
  /** 409: the rule cannot be activated or saved active; the checks name what blocks it. */
  'NOT_READY',
  /** 409: the rule is archived. */
  'RULE_ARCHIVED',
  /** 409: the status change does not fit the rule's status. */
  'INVALID_STATUS',
  /** 400: an event, field, operator or action type the catalog does not have, or a setting it refuses. */
  'INVALID_DEFINITION',
  /** 409: a re-run needs the confirmation that the rule changed, or the run has nothing to retry. */
  'RERUN_NOT_ALLOWED',
  /** 409: the firm's automations are paused, so nothing is run again by hand either. */
  'AUTOMATIONS_PAUSED',
  /** 409: a connection the action needs is not active; retries are paused. */
  'INTEGRATION_INACTIVE',
  /** 409: a person is not an active member of the firm. */
  'NOT_A_MEMBER',
  /** 409: the export is larger than 50,000 rows; narrow the filter. */
  'TOO_MANY_ROWS',
  /** 409: the template needs an integration or permission the firm does not have. */
  'TEMPLATE_UNAVAILABLE',
  /** 409 (AU-F31): Manual Event Confirmation is off in Automation Settings. */
  'MANUAL_CONFIRMATION_OFF',
  /** 409 (AU-F31): this occurrence is confirmed already; a confirmation never changes. */
  'ALREADY_CONFIRMED',
]);
export type AutomationErrorCode = z.infer<typeof AutomationErrorCode>;
