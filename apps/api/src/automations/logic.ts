import { BadRequestException } from '@nestjs/common';
import type {
  AutomationCheck,
  AutomationCondition,
  AutomationDefinition,
  AutomationDefinitionView,
  AutomationEventSource,
  AutomationOperator,
} from '@firmivra/types';
import { actionOf, eventOf, OPERATORS, VARIABLE_KEYS, variableRecordKind } from './catalog.js';

// The pure parts of Automations: checking a definition against the catalog, putting it in words,
// testing a record against its conditions, finding loops and keeping a template free of secrets.

export type Def = ReturnType<(typeof AutomationDefinition)['parse']>;
type Detail = { path: string; message: string };

export const invalidDefinition = (details: Detail[]) =>
  new BadRequestException({
    code: 'INVALID_DEFINITION',
    message: 'The rule is not valid for the catalog',
    details,
  });

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

const TOKEN = /\{\{\s*([a-zA-Z.]+)\s*\}\}/g;
/** A real calendar day, YYYY-MM-DD (never the 13th month or February 30th). */
const isDate = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

// ---------- Structure ----------

/** What the catalog refuses: an unknown event, field, operator or action type, a setting it does not have, a bad value. */
export function structureProblems(def: Def): Detail[] {
  const out: Detail[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  const event = eventOf(def.trigger.event);
  if (!event) add('trigger.event', 'This event is not in the catalog');
  else {
    if (event.module !== def.trigger.module)
      add('trigger.module', `This event belongs to ${event.module}`);
    if (!event.timings.includes(def.trigger.timing))
      add('trigger.timing', 'This event does not support this timing');
    if (def.trigger.source && !event.confirmation)
      add('trigger.source', 'Only a confirmed external outcome has a source to choose');
    // Automations Review 3 R03: only "On a date you choose" names a day.
    if (def.trigger.onDate && event.code !== ON_DATE)
      add('trigger.onDate', 'Only "On a date you choose" has a date');
  }
  const checkCondition = (c: Def['conditions'][number], at: string) => {
    const f = event?.conditionFields.find((x) => x.field === c.field);
    if (event && !f) return add(`${at}.field`, 'This event has no such field');
    if (!f) return;
    if (!OPERATORS[f.type].includes(c.operator))
      return add(`${at}.operator`, 'This field does not take this operator');
    const noValue = c.operator === 'EXISTS' || c.operator === 'NOT_EXISTS';
    if (noValue) {
      if (c.value !== undefined) add(`${at}.value`, 'This operator takes no value');
      return;
    }
    if (c.value === undefined) return add(`${at}.value`, 'Enter a value');
    const list = c.operator === 'INCLUDES' || c.operator === 'EXCLUDES';
    if (f.type === 'STATUS' || f.type === 'LIST') {
      const values = Array.isArray(c.value) ? c.value : [c.value];
      if (list && !Array.isArray(c.value)) return add(`${at}.value`, 'Choose one or more values');
      if (
        values.some(
          (v) =>
            typeof v !== 'string' || (f.options.length && !f.options.some((o) => o.value === v)),
        )
      )
        add(`${at}.value`, 'Choose from the field’s values');
      return;
    }
    if (Array.isArray(c.value)) return add(`${at}.value`, 'This operator takes one value');
    if ((f.type === 'NUMBER' || f.type === 'MONEY') && typeof c.value !== 'number')
      add(`${at}.value`, 'Enter a number');
    const days = c.operator === 'WITHIN_LAST' || c.operator === 'WITHIN_NEXT';
    if (f.type === 'DATE' && days) {
      if (
        typeof c.value !== 'number' ||
        !Number.isInteger(c.value) ||
        c.value < 0 ||
        c.value > 3660
      )
        add(`${at}.value`, 'Enter a number of days (0 to 3660)');
    } else if (f.type === 'DATE' && !isDate(c.value)) add(`${at}.value`, 'Enter a date');
    if (f.type === 'BOOLEAN' && typeof c.value !== 'boolean')
      add(`${at}.value`, 'Choose yes or no');
    if (f.type === 'TEXT' && typeof c.value !== 'string') add(`${at}.value`, 'Enter text');
  };
  def.conditions.forEach((c, i) => checkCondition(c, `conditions.${i}`));
  def.actions.forEach((a, i) => {
    const at = `actions.${i}`;
    // AU-F26 Conditional branch: an action's own conditions, on the event's fields.
    (a.onlyIf ?? []).forEach((c, j) => checkCondition(c, `${at}.onlyIf.${j}`));
    if (a.dependsOn != null && !def.actions.slice(0, i).some((x) => x.id === a.dependsOn))
      add(`${at}.dependsOn`, 'Depend on an earlier action of this rule');
    // Automations Review 3 R20, R21: business days are whole days; the first action has no
    // previous one to count from.
    if (a.delayUnit === 'BUSINESS_DAYS' && a.delayMinutes % 1_440 !== 0)
      add(`${at}.delayMinutes`, 'Enter a whole number of business days');
    if (a.delayFrom === 'PREVIOUS_ACTION' && i === 0)
      add(`${at}.delayFrom`, 'The first action can only count from the trigger');
    const info = actionOf(a.type);
    if (!info) return add(`${at}.type`, 'This action is not in the catalog');
    // AU-F18 to F20: an event about the firm itself has no client to act for.
    if (event && !event.hasClient && info.needsClient)
      add(`${at}.type`, 'This event has no client: choose an action that needs none');
    // An action on the event's own record (a lead, a tax return) only fits that kind's events.
    if (event && info.recordKind && event.recordKind !== info.recordKind)
      add(`${at}.type`, `This action works on a ${info.recordKind.replace(/_/g, ' ')}'s events`);
    for (const [key, value] of Object.entries(a.config)) {
      const f = info.fields.find((x) => x.key === key);
      if (!f) {
        add(`${at}.config.${key}`, 'This action has no such setting');
        continue;
      }
      if (value === null) continue;
      const path = `${at}.config.${key}`;
      switch (f.type) {
        case 'TEXT':
        case 'LONG_TEXT':
          if (typeof value !== 'string') add(path, 'Enter text');
          else
            for (const m of value.matchAll(TOKEN)) {
              const key = m[1] as string;
              const kind = variableRecordKind(key);
              if (!VARIABLE_KEYS.has(key)) add(path, `{{${key}}} is not an approved merge field`);
              // Automations Review 3 R15: an invoice's values only exist on an invoice trigger.
              else if (kind && event && event.recordKind !== kind)
                add(path, `{{${key}}} only works with a trigger about one ${kind}`);
            }
          break;
        case 'NUMBER':
          if (typeof value !== 'number' || value < 0 || value > 3_650)
            add(path, 'Enter a number of days');
          break;
        case 'TOGGLE':
          if (typeof value !== 'boolean') add(path, 'Choose yes or no');
          break;
        case 'SELECT':
          if (typeof value !== 'string' || !f.choices.some((c) => c.value === value))
            add(path, 'Choose from the setting’s values');
          break;
        case 'MULTI_SELECT':
          if (!Array.isArray(value) || value.some((v) => !f.choices.some((c) => c.value === v)))
            add(path, 'Choose from the setting’s values');
          break;
        case 'TEMPLATE':
        case 'MEMBER':
        case 'DOCUMENT_CATEGORY':
        case 'INTAKE_FORM':
        case 'TASK_TEMPLATE':
        case 'SERVICE':
        case 'RESOURCE':
          if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) add(path, 'Choose one');
          break;
        case 'TAGS':
          if (
            !Array.isArray(value) ||
            value.length > 20 ||
            new Set(value).size !== value.length ||
            value.some((v) => typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v))
          )
            add(path, 'Choose one to 20 of your firm’s tags');
          break;
        case 'MEMBERS':
          if (
            !Array.isArray(value) ||
            value.length > 20 ||
            new Set(value).size !== value.length ||
            value.some((v) => typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v))
          )
            add(path, 'Choose up to 20 members of your firm');
          break;
        default:
          break;
      }
    }
  });
  const q = def.settings.quietHours;
  if (q && q.start === q.end) add('settings.quietHours', 'The start and the end differ');
  return out;
}

/** Templates Review 3 M15: the library templates an action names, with the setting and its kind. */
export function templatesOf(a: {
  type?: string;
  config?: Record<string, unknown> | null;
}): { key: string; id: string; kind: string | null }[] {
  return (actionOf(currentActionType(a.type ?? ''))?.fields ?? []).flatMap((f) => {
    const id = a.config?.[f.key];
    return f.type === 'TEMPLATE' && typeof id === 'string'
      ? [{ key: f.key, id, kind: f.templateKind }]
      : [];
  });
}

/** Settings an action needs that are not there yet (a draft may lack them; activation may not). */
/** Automations Review 3 R03: the event whose rule runs on a day it names. */
export const ON_DATE = 'client.on_date';

export function missingSettings(def: Def): Detail[] {
  const out: Detail[] = [];
  if (def.trigger.event === ON_DATE && !def.trigger.onDate)
    out.push({ path: 'trigger.onDate', message: 'Choose the date the rule runs on' });
  def.actions.forEach((a, i) => {
    const info = actionOf(a.type);
    if (!info) return;
    for (const f of info.fields)
      if (
        f.required &&
        (a.config[f.key] === undefined ||
          a.config[f.key] === null ||
          a.config[f.key] === '' ||
          (Array.isArray(a.config[f.key]) && (a.config[f.key] as unknown[]).length === 0))
      )
        out.push({ path: `actions.${i}.config.${f.key}`, message: `${f.label} is required` });
    if (a.type === 'SEND_CLIENT_MESSAGE' && !a.config.templateId && !a.config.body)
      out.push({
        path: `actions.${i}.config.body`,
        message: 'Choose a template or write the message',
      });
    if (a.type === 'SEND_CLIENT_EMAIL' && !a.config.templateId && !a.config.body)
      out.push({
        path: `actions.${i}.config.body`,
        message: 'Choose an email template or write the email',
      });
    if (a.type === 'SEND_CLIENT_SMS' && !a.config.templateId && !a.config.body)
      out.push({
        path: `actions.${i}.config.body`,
        message: 'Choose a text template or write the text',
      });
  });
  return out;
}

// ---------- Words ----------

const OPERATOR_WORDS: Record<AutomationOperator, string> = {
  IS: 'is',
  IS_NOT: 'is not',
  INCLUDES: 'is one of',
  EXCLUDES: 'is none of',
  GREATER_THAN: 'is more than',
  LESS_THAN: 'is less than',
  BEFORE: 'is before',
  AFTER: 'is after',
  CONTAINS: 'contains',
  EXISTS: 'is set',
  NOT_EXISTS: 'is not set',
  ON: 'is on',
  WITHIN_LAST: 'is within the last',
  WITHIN_NEXT: 'is within the next',
  NOT_CONTAINS: 'does not contain',
};

/**
 * Automations Review 3 R06: rules saved in the first shape (the R38 seed) wrote lower-case codes,
 * such as `send_email` and `is`. They are read as today's codes everywhere (the rule, its runs and
 * the engine), so their runs open instead of failing the page's check.
 */
const OLD_ACTION_TYPES: Record<string, string> = {
  send_email: 'SEND_CLIENT_EMAIL',
  send_sms: 'SEND_CLIENT_SMS',
  send_text: 'SEND_CLIENT_SMS',
  send_message: 'SEND_CLIENT_MESSAGE',
  add_note: 'ADD_CLIENT_NOTE',
  add_tag: 'ADD_CLIENT_TAGS',
  add_tags: 'ADD_CLIENT_TAGS',
  remove_tag: 'REMOVE_CLIENT_TAGS',
  remove_tags: 'REMOVE_CLIENT_TAGS',
};
const OLD_OPERATORS: Record<string, AutomationOperator> = {
  EQUALS: 'IS',
  NOT_EQUALS: 'IS_NOT',
  IN: 'INCLUDES',
  NOT_IN: 'EXCLUDES',
};

/**
 * R24: settings the first shape named differently (its Create task wrote the task template as
 * `templateId`). Read under today's names, so the engine applies them and a template exports.
 */
const OLD_CONFIG_KEYS: Record<string, Record<string, string>> = {
  CREATE_TASK: { templateId: 'taskTemplateId' },
};

/** R24: condition fields the first shape named differently (`client.type` is `clientType`). */
const OLD_FIELDS: Record<string, string> = { 'client.type': 'clientType' };
export const currentField = (field: string): string => OLD_FIELDS[field] ?? field;

export function currentConfig<T>(type: string, config: Record<string, T>): Record<string, T> {
  const renames = OLD_CONFIG_KEYS[type];
  if (!renames) return config;
  const out = { ...config };
  for (const [old, now] of Object.entries(renames)) {
    if (old in out && !(now in out)) {
      out[now] = out[old] as T;
      delete out[old];
    }
  }
  return out;
}

export function currentActionType(type: string): string {
  const old = OLD_ACTION_TYPES[type];
  if (old) return old;
  const code = type
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  return /^[A-Z][A-Z0-9_]{1,39}$/.test(code) ? code : 'UNKNOWN_ACTION';
}

export function currentOperator(op: string): AutomationOperator {
  const code = String(op)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_');
  return code in OPERATOR_WORDS
    ? (code as AutomationOperator)
    : (OLD_OPERATORS[code] ?? (op as AutomationOperator));
}

export function triggerSummary(t: {
  event: string;
  timing: string;
  offsetValue: number | null;
  offsetUnit: string | null;
  onDate?: string | null;
}): string {
  const label = eventOf(t.event)?.label ?? t.event;
  if (t.event === ON_DATE && t.onDate) return `${label}: ${t.onDate}`;
  if (t.timing === 'BEFORE' || t.timing === 'AFTER') {
    const unit =
      t.offsetUnit === 'BUSINESS_DAY' ? 'business day' : (t.offsetUnit ?? '').toLowerCase();
    return `${label}: ${t.offsetValue} ${unit}${t.offsetValue === 1 ? '' : 's'} ${t.timing === 'BEFORE' ? 'before' : 'after'}`;
  }
  return label;
}

export function appliesTo(
  event: string,
  conditions: AutomationCondition[],
  matchMode: string,
  /**
   * Automations Review Two R05: the firm's names for the records a condition names (tags,
   * people, appointment types), by id; an id it lacks reads as "a removed choice", never the id.
   */
  labels: ReadonlyMap<string, string> = new Map(),
): string {
  if (conditions.length === 0) return 'All records';
  const e = eventOf(event);
  const parts = conditions.map((c) => {
    const f = e?.conditionFields.find((x) => x.field === c.field);
    // AU-F01: a choice reads as its label ("Business"), not its code; money reads as dollars.
    const word = (v: unknown) =>
      (f?.type === 'MONEY' && typeof v === 'number' ? USD.format(v / 100) : undefined) ??
      f?.options.find((o) => o.value === v)?.label ??
      (typeof v === 'string' && labels.has(v) ? labels.get(v)! : undefined) ??
      (typeof v === 'string' && UUID_ONLY.test(v) ? 'a removed choice' : String(v));
    const value =
      c.value === undefined
        ? ''
        : ` ${Array.isArray(c.value) ? c.value.map(word).join(', ') : word(c.value)}`;
    const op = currentOperator(c.operator);
    const unit = op === 'WITHIN_LAST' || op === 'WITHIN_NEXT' ? ' days' : '';
    return `${f?.label ?? c.field} ${OPERATOR_WORDS[op] ?? op.toLowerCase()}${value}${unit}`;
  });
  return parts.join(matchMode === 'ANY' ? ' or ' : ' and ');
}

export const actionsSummary = (actions: { type: string }[]) =>
  actions.map((a) => actionOf(a.type)?.label ?? a.type).join(', ');

/** One action in a sentence for the Review step (never a message body). */
export function actionSummary(a: {
  type: string;
  delayMinutes: number;
  delayUnit?: string;
  delayFrom?: string;
  config: Record<string, unknown>;
}) {
  const label = actionOf(a.type)?.label ?? a.type;
  return `${label}, ${delayWords(a)}`;
}

/** Automations Review 3 R20, R21: a delay in words ("2 business days after the previous action"). */
export function delayWords(a: { delayMinutes: number; delayUnit?: string; delayFrom?: string }) {
  const from = a.delayFrom === 'PREVIOUS_ACTION' ? 'the previous action' : 'the trigger';
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
  if (a.delayUnit === 'BUSINESS_DAYS')
    return `${n(Math.round(a.delayMinutes / 1_440), 'business day')} after ${from}`;
  if (a.delayMinutes <= 0)
    return a.delayFrom === 'PREVIOUS_ACTION' ? 'when the previous action finishes' : 'right away';
  const amount =
    a.delayMinutes % 1_440 === 0
      ? n(a.delayMinutes / 1_440, 'day')
      : a.delayMinutes % 60 === 0
        ? n(a.delayMinutes / 60, 'hour')
        : n(a.delayMinutes, 'minute');
  return `${amount} after ${from}`;
}

// ---------- A definition as stored and as shown ----------

export interface Defaults {
  defaultDedupeDays: number;
}

/** AU-F30: a confirmable event's source (Manual confirmation by default); null for any other. */
export function sourceOf(event: string, source: unknown): AutomationEventSource | null {
  if (!eventOf(event)?.confirmation) return null;
  return source === 'INTEGRATION_VERIFIED' || source === 'EITHER' ? source : 'MANUAL';
}

/** The shape a version stores: settings filled in with the firm's defaults, logging always on. */
export function stored(def: Def, defaults: Defaults) {
  const source = sourceOf(def.trigger.event, def.trigger.source);
  return {
    trigger: {
      module: def.trigger.module,
      event: def.trigger.event,
      timing: def.trigger.timing,
      offsetValue:
        def.trigger.timing === 'BEFORE' || def.trigger.timing === 'AFTER'
          ? (def.trigger.offsetValue ?? null)
          : null,
      offsetUnit:
        def.trigger.timing === 'BEFORE' || def.trigger.timing === 'AFTER'
          ? (def.trigger.offsetUnit ?? null)
          : null,
    },
    matchMode: def.matchMode,
    conditions: def.conditions.map((c) => ({
      field: c.field,
      operator: c.operator,
      ...(c.value === undefined ? {} : { value: c.value }),
    })),
    actions: def.actions.map((a) => ({
      id: a.id,
      type: a.type,
      config: a.config,
      delayMinutes: a.delayMinutes,
      // Automations Review 3 R20, R21: kept only when they differ from plain time from the trigger.
      ...(a.delayUnit && a.delayUnit !== 'MINUTES' ? { delayUnit: a.delayUnit } : {}),
      ...(a.delayFrom === 'PREVIOUS_ACTION' ? { delayFrom: a.delayFrom } : {}),
      dependsOn: a.dependsOn ?? null,
      // AU-F26 Conditional branch: kept with the action (and its version).
      ...(a.onlyIf?.length
        ? {
            onlyIf: a.onlyIf.map((c) => ({
              field: c.field,
              operator: c.operator,
              ...(c.value === undefined ? {} : { value: c.value }),
            })),
          }
        : {}),
    })),
    settings: {
      preventDuplicatesDays: def.settings.preventDuplicatesDays ?? defaults.defaultDedupeDays,
      logAll: true,
      notifyOnFailureUserIds: def.settings.notifyOnFailureUserIds,
      addToCalendar: def.settings.addToCalendar,
      quietHours: def.settings.quietHours ?? null,
      safetyThreshold: def.settings.safetyThreshold ?? null,
      missedRunPolicy: def.settings.missedRunPolicy ?? null,
      missedRunWindowDays: def.settings.missedRunWindowDays ?? null,
      // The version's trigger columns hold no source; it travels with the settings.
      ...(source ? { triggerSource: source } : {}),
      // Automations Review 3 R03: so does the day an "On a date you choose" rule runs on.
      ...(def.trigger.event === ON_DATE && def.trigger.onDate
        ? { triggerDate: def.trigger.onDate }
        : {}),
    },
  };
}

type VersionRow = {
  triggerModule: AutomationDefinitionView['trigger']['module'];
  triggerEvent: string;
  timing: AutomationDefinitionView['trigger']['timing'];
  offsetValue: number | null;
  offsetUnit: AutomationDefinitionView['trigger']['offsetUnit'];
  matchMode: AutomationDefinitionView['matchMode'];
  conditions: unknown;
  actions: unknown;
  settings: unknown;
};

export function viewOf(v: VersionRow): AutomationDefinitionView {
  const s = (v.settings ?? {}) as Record<string, unknown>;
  const q = s.quietHours as { start?: string; end?: string } | null | undefined;
  return {
    trigger: {
      module: v.triggerModule,
      event: v.triggerEvent,
      timing: v.timing,
      offsetValue: v.offsetValue,
      offsetUnit: v.offsetUnit,
      source: sourceOf(v.triggerEvent, s.triggerSource),
      onDate:
        v.triggerEvent === ON_DATE && typeof s.triggerDate === 'string' ? s.triggerDate : null,
    },
    matchMode: v.matchMode,
    conditions: (Array.isArray(v.conditions) ? v.conditions : []).map((c) => {
      const x = c as { field: string; operator: AutomationOperator; value?: unknown };
      return {
        field: currentField(x.field),
        operator: currentOperator(x.operator),
        value: (x.value ?? null) as string | number | boolean | string[] | null,
      };
    }),
    actions: (Array.isArray(v.actions) ? v.actions : []).map((a) => {
      const x = a as {
        id: string;
        type: string;
        config?: Record<string, never>;
        delayMinutes?: number;
        delayUnit?: string;
        delayFrom?: string;
        dependsOn?: string | null;
        onlyIf?: { field: string; operator: AutomationOperator; value?: unknown }[];
      };
      const type = currentActionType(x.type);
      return {
        id: x.id,
        type,
        config: currentConfig(type, x.config ?? {}),
        delayMinutes: x.delayMinutes ?? 0,
        ...(x.delayUnit === 'HOURS' || x.delayUnit === 'DAYS' || x.delayUnit === 'BUSINESS_DAYS'
          ? { delayUnit: x.delayUnit }
          : {}),
        ...(x.delayFrom === 'PREVIOUS_ACTION' ? { delayFrom: x.delayFrom } : {}),
        dependsOn: x.dependsOn ?? null,
        ...(Array.isArray(x.onlyIf) && x.onlyIf.length
          ? {
              onlyIf: x.onlyIf.map((c) => ({
                field: currentField(c.field),
                operator: currentOperator(c.operator),
                ...(c.value === undefined || c.value === null
                  ? {}
                  : { value: c.value as string | number | boolean | string[] }),
              })),
            }
          : {}),
      };
    }),
    settings: {
      preventDuplicatesDays: Number(s.preventDuplicatesDays ?? 0),
      logAll: s.logAll !== false,
      notifyOnFailureUserIds: (Array.isArray(s.notifyOnFailureUserIds)
        ? s.notifyOnFailureUserIds
        : []) as string[],
      addToCalendar: s.addToCalendar === true,
      quietHours: q?.start && q.end ? { start: q.start, end: q.end } : null,
      safetyThreshold: typeof s.safetyThreshold === 'number' ? s.safetyThreshold : null,
      missedRunPolicy:
        s.missedRunPolicy === 'RUN_ONCE' ||
        s.missedRunPolicy === 'SKIP' ||
        s.missedRunPolicy === 'REPLAY_WINDOW'
          ? s.missedRunPolicy
          : null,
      missedRunWindowDays: typeof s.missedRunWindowDays === 'number' ? s.missedRunWindowDays : null,
    },
  };
}

/** The stored shape of a view, as a definition (to preview or save again). */
export function defOf(view: AutomationDefinitionView): Def {
  return {
    trigger: {
      module: view.trigger.module,
      event: view.trigger.event,
      timing: view.trigger.timing,
      offsetValue: view.trigger.offsetValue,
      offsetUnit: view.trigger.offsetUnit,
      ...(view.trigger.source ? { source: view.trigger.source } : {}),
      ...(view.trigger.onDate ? { onDate: view.trigger.onDate } : {}),
    },
    matchMode: view.matchMode,
    conditions: view.conditions.map((c) => ({
      field: c.field,
      operator: c.operator,
      ...(c.value === null ? {} : { value: c.value }),
    })),
    actions: view.actions,
    settings: {
      preventDuplicatesDays: view.settings.preventDuplicatesDays,
      logAll: view.settings.logAll,
      notifyOnFailureUserIds: view.settings.notifyOnFailureUserIds,
      addToCalendar: view.settings.addToCalendar,
      quietHours: view.settings.quietHours,
      safetyThreshold: view.settings.safetyThreshold,
      missedRunPolicy: view.settings.missedRunPolicy,
      missedRunWindowDays: view.settings.missedRunWindowDays,
    },
  } as Def;
}

// ---------- Conditions ----------

export type FieldValue = string | number | boolean | string[] | null;

const same = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** `today` is the firm's day (YYYY-MM-DD): Within the last or next N days counts from it. */
export function conditionHolds(
  fields: Record<string, FieldValue>,
  c: { field: string; operator: AutomationOperator; value?: unknown },
  today?: string,
): boolean {
  const v = fields[c.field] ?? null;
  const set = v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
  const want = c.value;
  const op = currentOperator(c.operator);
  switch (op) {
    case 'EXISTS':
      return set;
    case 'NOT_EXISTS':
      return !set;
    case 'IS':
      return same(v, want);
    case 'IS_NOT':
      return !same(v, want);
    case 'INCLUDES':
    case 'EXCLUDES': {
      const wanted = Array.isArray(want) ? want : [want];
      const have = Array.isArray(v) ? v : [v];
      const hit = have.some((x) => wanted.some((w) => same(x, w)));
      return op === 'INCLUDES' ? hit : !hit;
    }
    case 'GREATER_THAN':
      return typeof v === 'number' && typeof want === 'number' && v > want;
    case 'LESS_THAN':
      return typeof v === 'number' && typeof want === 'number' && v < want;
    case 'BEFORE':
      return typeof v === 'string' && typeof want === 'string' && v < want;
    case 'AFTER':
      return typeof v === 'string' && typeof want === 'string' && v > want;
    case 'CONTAINS':
      return (
        typeof v === 'string' &&
        typeof want === 'string' &&
        v.toLowerCase().includes(want.toLowerCase())
      );
    case 'NOT_CONTAINS':
      return (
        typeof want === 'string' &&
        !(typeof v === 'string' && v.toLowerCase().includes(want.toLowerCase()))
      );
    case 'ON':
      return typeof v === 'string' && typeof want === 'string' && v === want;
    case 'WITHIN_LAST':
    case 'WITHIN_NEXT': {
      if (typeof v !== 'string' || typeof want !== 'number' || !today) return false;
      const diff = Math.round(
        (Date.parse(`${v}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
      );
      return op === 'WITHIN_LAST' ? diff <= 0 && -diff <= want : diff >= 0 && diff <= want;
    }
  }
}

export function matches(
  fields: Record<string, FieldValue>,
  mode: 'ALL' | 'ANY',
  conditions: { field: string; operator: AutomationOperator; value?: unknown }[],
  today?: string,
): boolean {
  if (conditions.length === 0) return true;
  return mode === 'ANY'
    ? conditions.some((c) => conditionHolds(fields, c, today))
    : conditions.every((c) => conditionHolds(fields, c, today));
}

// ---------- Loops ----------

/** The events a rule's actions can bring about (a task due soon is overdue before long). */
export function produces(actions: { type: string; config: Record<string, unknown> }[]): string[] {
  const out = new Set<string>();
  for (const a of actions) {
    if (a.type === 'CREATE_TASK') {
      const days = a.config.dueInDays;
      if (typeof days !== 'number' || days <= 1) out.add('task.overdue');
      // Automations Review 3 R18: a task made for a chosen assignee is an assignment.
      if (typeof a.config.assigneeUserId === 'string') out.add('task.assigned');
    }
    // A tag added or removed is a tag change; a new assignee is an assignment change.
    if (a.type === 'ADD_CLIENT_TAGS' || a.type === 'REMOVE_CLIENT_TAGS')
      out.add('client.tags_changed');
    if (a.type === 'ASSIGN_CLIENT') out.add('client.assignment_changed');
    // A new deadline is one approaching.
    if (a.type === 'CREATE_DEADLINE') out.add('deadline.approaching');
    // A follow-up set is one coming due.
    if (a.type === 'SCHEDULE_LEAD_FOLLOW_UP') out.add('lead.follow_up_due');
    // A status set by a rule is a status change (a priority has no event).
    if (a.type === 'UPDATE_CLIENT_STATUS') out.add('client.status_changed');
    // An intake form sent is a sent form (and, with a near due date, one coming due).
    if (a.type === 'SEND_INTAKE') {
      out.add('intake.sent');
      out.add('intake.due');
    }
    // A document request is a new request (and, with a near due date, one coming due).
    if (a.type === 'REQUEST_DOCUMENTS') {
      out.add('document.requested');
      out.add('document.request_due');
    }
  }
  return [...out];
}

export interface RuleNode {
  id: string;
  name: string;
  event: string;
  actions: { type: string; config: Record<string, unknown> }[];
}

/**
 * A rule whose actions bring about an event that starts itself, or that starts another rule that
 * leads back (A starts B starts A), and the longest chain of rules one event can start.
 */
export function loopProblems(
  self: RuleNode,
  others: RuleNode[],
  maxDepth: number,
): { code: 'LOOP_RISK' | 'DEPTH_EXCEEDED'; message: string }[] {
  const all = [self, ...others.filter((o) => o.id !== self.id)];
  const next = (n: RuleNode) => all.filter((m) => produces(n.actions).includes(m.event));
  const problems: { code: 'LOOP_RISK' | 'DEPTH_EXCEEDED'; message: string }[] = [];
  let loop: string | null = null;
  let deepest = 0;
  const walk = (n: RuleNode, path: string[]) => {
    for (const m of next(n)) {
      if (m.id === self.id) {
        loop ??= [...path.map((p) => p), self.name].join(' → ');
        continue;
      }
      if (path.includes(m.name)) continue;
      deepest = Math.max(deepest, path.length);
      walk(m, [...path, m.name]);
    }
  };
  walk(self, [self.name]);
  if (loop) problems.push({ code: 'LOOP_RISK', message: `This rule can start itself: ${loop}.` });
  if (!loop && deepest > maxDepth)
    problems.push({
      code: 'DEPTH_EXCEEDED',
      message: `One event could start a chain of ${deepest + 1} rules; the limit is ${maxDepth}.`,
    });
  return problems;
}

// ---------- Templates ----------

const SECRET = /^(sk_|pk_|rk_|xox[abp]-|ghp_|gho_|AKIA|eyJ)|bearer\s+\S{10,}|[A-Za-z0-9_-]{40,}/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A value that is a record id and nothing else. */
const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const namesNoRecord = (c: { value?: unknown }) =>
  !(Array.isArray(c.value) ? c.value : [c.value]).some(
    (v) => typeof v === 'string' && UUID.test(v),
  );

/**
 * A definition for a template: the choices of a firm's own records (a template, a person) are left
 * out, and so is a value that looks like a secret or token; a record id typed into an action's
 * text is refused. Automations Review Two R04: a condition that names one of the firm's records (a
 * tag, a person, an appointment type) is left out, never refused, so a rule that passed review
 * saves as a template; whoever uses the template chooses their own. An action's Only if too (R34).
 */
export function forTemplate(def: Def): Def {
  const problems: Detail[] = [];
  const actions = def.actions.map((a, i) => {
    const info = actionOf(a.type);
    const config: Record<string, string | number | boolean | string[] | null> = {};
    for (const [key, value] of Object.entries(a.config)) {
      const f = info?.fields.find((x) => x.key === key);
      // R24: a setting the action no longer has does nothing, so a template leaves it out.
      if (info && !f) continue;
      if (
        f?.type === 'TEMPLATE' ||
        f?.type === 'MEMBER' ||
        f?.type === 'TAGS' ||
        f?.type === 'DOCUMENT_CATEGORY' ||
        f?.type === 'INTAKE_FORM' ||
        f?.type === 'TASK_TEMPLATE' ||
        f?.type === 'SERVICE' ||
        f?.type === 'RESOURCE' ||
        f?.type === 'MEMBERS'
      )
        continue;
      if (typeof value === 'string' && SECRET.test(value)) continue;
      if (typeof value === 'string' && UUID.test(value))
        problems.push({
          path: `actions.${i}.config.${key}`,
          message: 'A template names no record',
        });
      config[key] = value;
    }
    const { onlyIf, ...rest } = a;
    const kept = (onlyIf ?? []).filter(namesNoRecord);
    return { ...rest, config, ...(kept.length ? { onlyIf: kept } : {}) };
  });
  const conditions = def.conditions.filter(namesNoRecord);
  if (problems.length > 0) throw invalidDefinition(problems);
  return {
    ...def,
    actions,
    conditions,
    settings: { ...def.settings, notifyOnFailureUserIds: [] },
  } as Def;
}

// ---------- Merge fields ----------

export function fill(text: string, values: Record<string, string>): string {
  return text.replace(TOKEN, (_m, key: string) => values[key] ?? '');
}

export type { AutomationCheck };
