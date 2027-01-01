import { describe, expect, it } from 'vitest';
import { AutomationDefinition } from '@firmivra/types';
import {
  ACTIONS,
  EVENTS,
  OPERATORS,
  PROVIDER_EVENT,
  VARIABLE_KEYS,
  eventOf,
  setProviderEventTypes,
} from '../../src/automations/catalog.js';
import { mayAct, permsOf } from '../../src/automations/automations.common.js';
import { quietUntil } from '../../src/automations/engine.service.js';
import {
  appliesTo,
  conditionHolds,
  currentActionType,
  currentOperator,
  defOf,
  fill,
  forTemplate,
  loopProblems,
  matches,
  missingSettings,
  produces,
  stored,
  structureProblems,
  triggerSummary,
  viewOf,
} from '../../src/automations/logic.js';
import { timingHolds } from '../../src/automations/matching.js';
import { STARTERS } from '../../src/automations/starters.js';

const def = (over: object = {}) =>
  AutomationDefinition.parse({
    trigger: { module: 'CLIENTS', event: 'client.created' },
    actions: [{ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Hello {{client.name}}' } }],
    ...over,
  });
const staff = (role: string) =>
  ({ kind: 'staff', businessId: 'b', role }) as unknown as Parameters<typeof permsOf>[1];

describe('the catalog', () => {
  it('offers valid events and actions, and operators by field type', () => {
    expect(new Set(EVENTS.map((e) => e.code)).size).toBe(EVENTS.length);
    for (const e of EVENTS) {
      expect(e.timings.length).toBeGreaterThan(0);
      for (const f of e.conditionFields) expect(f.operators).toEqual(OPERATORS[f.type]);
    }
    expect(new Set(ACTIONS.map((a) => a.type)).size).toBe(ACTIONS.length);
    expect(eventOf('nope')).toBeUndefined();
    expect(VARIABLE_KEYS.has('client.name')).toBe(true);
  });

  it('has starters that are valid for the catalog', () => {
    for (const s of STARTERS) {
      expect(structureProblems(s.definition)).toEqual([]);
      expect(missingSettings(s.definition)).toEqual([]);
    }
  });
});

describe('checking a definition', () => {
  it('accepts a good one and names every problem with its path', () => {
    expect(structureProblems(def())).toEqual([]);
    const paths = (d: object) => structureProblems(def(d)).map((p) => p.path);
    expect(paths({ trigger: { module: 'CLIENTS', event: 'nope.event' } })).toEqual([
      'trigger.event',
    ]);
    expect(paths({ trigger: { module: 'TASKS', event: 'client.created' } })).toEqual([
      'trigger.module',
    ]);
    expect(
      paths({
        trigger: {
          module: 'CLIENTS',
          event: 'client.created',
          timing: 'BEFORE',
          offsetValue: 1,
          offsetUnit: 'DAY',
        },
      }),
    ).toEqual(['trigger.timing']);
    expect(paths({ conditions: [{ field: 'zip', operator: 'IS', value: 'x' }] })).toEqual([
      'conditions.0.field',
    ]);
    expect(
      paths({ conditions: [{ field: 'source', operator: 'GREATER_THAN', value: 1 }] }),
    ).toEqual(['conditions.0.operator']);
    expect(
      paths({ conditions: [{ field: 'clientType', operator: 'INCLUDES', value: 'BUSINESS' }] }),
    ).toEqual(['conditions.0.value']);
    expect(
      paths({
        conditions: [{ field: 'clientType', operator: 'INCLUDES', value: ['BUSINESS', 'X'] }],
      }),
    ).toEqual(['conditions.0.value']);
    expect(
      paths({ conditions: [{ field: 'source', operator: 'NOT_EXISTS', value: 'x' }] }),
    ).toEqual(['conditions.0.value']);
    expect(paths({ actions: [{ id: 'a', type: 'NOPE' }] })).toEqual(['actions.0.type']);
    expect(
      paths({ actions: [{ id: 'a', type: 'ADD_CLIENT_NOTE', config: { body: 'x', extra: 1 } }] }),
    ).toEqual(['actions.0.config.extra']);
    expect(
      paths({
        actions: [{ id: 'a', type: 'ADD_CLIENT_NOTE', config: { body: '{{client.ssn}}' } }],
      }),
    ).toEqual(['actions.0.config.body']);
    expect(
      paths({
        actions: [
          { id: 'a', type: 'ADD_CLIENT_NOTE', config: { body: 'x' } },
          { id: 'b', type: 'ADD_CLIENT_NOTE', config: { body: 'y' }, dependsOn: 'zzz' },
        ],
      }),
    ).toEqual(['actions.1.dependsOn']);
    expect(paths({ settings: { quietHours: { start: '08:00', end: '08:00' } } })).toEqual([
      'settings.quietHours',
    ]);
  });

  it('lists what a draft still lacks', () => {
    expect(
      missingSettings(def({ actions: [{ id: 't', type: 'CREATE_TASK', config: {} }] })).map(
        (m) => m.path,
      ),
    ).toEqual(['actions.0.config.title']);
    expect(
      missingSettings(def({ actions: [{ id: 'm', type: 'SEND_CLIENT_MESSAGE', config: {} }] })).map(
        (m) => m.path,
      ),
    ).toEqual(['actions.0.config.body']);
    expect(
      missingSettings(
        def({ actions: [{ id: 'm', type: 'SEND_CLIENT_MESSAGE', config: { templateId: 'x' } }] }),
      ),
    ).toEqual([]);
  });
});

describe('words, conditions and timing', () => {
  it('puts a rule in words', () => {
    expect(
      triggerSummary({
        event: 'invoice.overdue',
        timing: 'AFTER',
        offsetValue: 1,
        offsetUnit: 'DAY',
      }),
    ).toBe('Invoice overdue: 1 day after');
    expect(
      triggerSummary({
        event: 'client.created',
        timing: 'BEFORE',
        offsetValue: 2,
        offsetUnit: 'BUSINESS_DAY',
      }),
    ).toBe('New client added: 2 business days before');
    expect(
      triggerSummary({
        event: 'client.created',
        timing: 'IMMEDIATE',
        offsetValue: null,
        offsetUnit: null,
      }),
    ).toBe('New client added');
    expect(appliesTo('client.created', [], 'ALL')).toBe('All records');
    expect(
      appliesTo('invoice.overdue', [{ field: 'dueOn', operator: 'WITHIN_LAST', value: 5 }], 'ALL'),
    ).toBe('Due date is within the last 5 days');
    expect(
      appliesTo(
        'client.created',
        [
          { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
          { field: 'source', operator: 'EXISTS' },
        ],
        'ANY',
      ),
    ).toBe('Client type is Business or Source is set');
    // Money is kept in cents and reads as dollars.
    expect(
      appliesTo(
        'invoice.overdue',
        [
          { field: 'totalCents', operator: 'IS', value: 11_117 },
          { field: 'balanceCents', operator: 'GREATER_THAN', value: 100_000 },
        ],
        'ALL',
      ),
    ).toMatch(/^Invoice total is \$111\.17 and Balance due .*\$1,000\.00$/);
    // Automations Review Two R05: a tag reads as its name, never its id; an unknown id stays hidden.
    const tag = '01a14c08-b3bc-71b9-8871-3093128ae2be';
    const gone = '01a14c08-b3bc-71b9-8871-3093128ae2bf';
    const tagged = appliesTo(
      'client.tags_changed',
      [{ field: 'tags', operator: 'INCLUDES', value: [tag, gone] }],
      'ALL',
      new Map([[tag, 'VIP (fake)']]),
    );
    expect(tagged).toContain('VIP (fake), a removed choice');
    expect(tagged).not.toContain(tag);
  });

  it('tests a record against conditions', () => {
    const f = {
      clientType: 'BUSINESS',
      totalCents: 5_000,
      source: 'Referral',
      due: '2026-03-01',
      tags: ['a', 'b'] as string[],
    };
    const c = (operator: never, field: string, value?: unknown) =>
      conditionHolds(f, { field, operator, value });
    expect(c('IS' as never, 'clientType', 'business')).toBe(true);
    expect(c('IS_NOT' as never, 'clientType', 'INDIVIDUAL')).toBe(true);
    expect(c('INCLUDES' as never, 'clientType', ['INDIVIDUAL', 'BUSINESS'])).toBe(true);
    expect(c('EXCLUDES' as never, 'clientType', ['BUSINESS'])).toBe(false);
    expect(c('INCLUDES' as never, 'tags', ['b'])).toBe(true);
    expect(c('GREATER_THAN' as never, 'totalCents', 4_000)).toBe(true);
    expect(c('LESS_THAN' as never, 'totalCents', 4_000)).toBe(false);
    expect(c('GREATER_THAN' as never, 'source', 1)).toBe(false);
    expect(c('BEFORE' as never, 'due', '2026-04-01')).toBe(true);
    expect(c('AFTER' as never, 'due', '2026-04-01')).toBe(false);
    expect(c('CONTAINS' as never, 'source', 'ferr')).toBe(true);
    expect(c('EXISTS' as never, 'missing')).toBe(false);
    expect(c('NOT_EXISTS' as never, 'missing')).toBe(true);
    const list = [
      { field: 'clientType', operator: 'IS' as const, value: 'BUSINESS' },
      { field: 'source', operator: 'IS' as const, value: 'Web' },
    ];
    expect(matches(f, 'ALL', list)).toBe(false);
    expect(matches(f, 'ANY', list)).toBe(true);
    expect(matches(f, 'ALL', [])).toBe(true);
  });

  it('On, Within the last or next N days (from the firm’s today) and Does not contain (AU-F23)', () => {
    const f = { due: '2026-11-10', added: '2026-11-01', source: 'Referral', none: null };
    const today = '2026-11-07';
    const c = (operator: never, field: string, value?: unknown) =>
      conditionHolds(f, { field, operator, value }, today);
    expect(c('ON' as never, 'due', '2026-11-10')).toBe(true);
    expect(c('ON' as never, 'due', '2026-11-09')).toBe(false);
    // Today counts; the next 3 days reach the 10th, the next 2 do not.
    expect(c('WITHIN_NEXT' as never, 'due', 3)).toBe(true);
    expect(c('WITHIN_NEXT' as never, 'due', 2)).toBe(false);
    expect(c('WITHIN_LAST' as never, 'due', 30)).toBe(false);
    expect(c('WITHIN_LAST' as never, 'added', 6)).toBe(true);
    expect(c('WITHIN_LAST' as never, 'added', 5)).toBe(false);
    expect(c('WITHIN_NEXT' as never, 'none', 30)).toBe(false);
    // Without the firm's day, a period can't be measured: it never matches.
    expect(conditionHolds(f, { field: 'due', operator: 'WITHIN_NEXT', value: 3 })).toBe(false);
    expect(c('NOT_CONTAINS' as never, 'source', 'web')).toBe(true);
    expect(c('NOT_CONTAINS' as never, 'source', 'ferr')).toBe(false);
    expect(c('NOT_CONTAINS' as never, 'none', 'x')).toBe(true);
    expect(matches(f, 'ALL', [{ field: 'due', operator: 'WITHIN_NEXT', value: 3 }], today)).toBe(
      true,
    );
  });

  it('times boundaries, zero offsets and the clock change in the firm’s zone (AU-Y09)', () => {
    const at = new Date('2026-11-02T05:00:00Z');
    const day = (timing: 'BEFORE' | 'AFTER', offsetValue: number) =>
      ({ timing, offsetValue, offsetUnit: 'DAY' }) as const;
    // Exactly the offset away counts; a millisecond short does not.
    expect(timingHolds(day('BEFORE', 1), at, new Date('2026-11-01T05:00:00Z'))).toBe(true);
    expect(timingHolds(day('BEFORE', 1), at, new Date('2026-11-01T04:59:59.999Z'))).toBe(false);
    expect(timingHolds(day('AFTER', 1), at, new Date('2026-11-03T05:00:00Z'))).toBe(true);
    expect(timingHolds(day('AFTER', 1), at, new Date('2026-11-03T04:59:59.999Z'))).toBe(false);
    // A zero offset is the moment itself.
    expect(timingHolds(day('AFTER', 0), at, at)).toBe(true);
    // No reference date: a before or after timing never holds.
    expect(timingHolds(day('AFTER', 1), null, at)).toBe(false);
    // Quiet hours across the night the clocks go back in New York (Nov 1, 2026): 22:30 EDT on
    // Oct 31 waits until 08:00 EST, which is 13:00 UTC (not 12:00).
    const q = { start: '21:00', end: '08:00' };
    expect(quietUntil(new Date('2026-11-01T02:30:00Z'), 'America/New_York', q)?.toISOString()).toBe(
      '2026-11-01T13:00:00.000Z',
    );
    // And the spring night (Mar 8, 2026): 23:00 EST waits until 08:00 EDT, 12:00 UTC.
    expect(quietUntil(new Date('2026-03-08T04:00:00Z'), 'America/New_York', q)?.toISOString()).toBe(
      '2026-03-08T12:00:00.000Z',
    );
    // Within the last or next N days count the firm's calendar days across the change.
    const f = { due: '2026-11-03' };
    expect(
      conditionHolds(f, { field: 'due', operator: 'WITHIN_NEXT', value: 3 }, '2026-10-31'),
    ).toBe(true);
    expect(
      conditionHolds(f, { field: 'due', operator: 'WITHIN_NEXT', value: 2 }, '2026-10-31'),
    ).toBe(false);
  });

  it('measures timing from the record’s date', () => {
    const at = new Date('2026-06-10T00:00:00Z');
    const before = { timing: 'BEFORE' as const, offsetValue: 7, offsetUnit: 'DAY' as const };
    expect(timingHolds(before, at, new Date('2026-06-02T00:00:00Z'))).toBe(false);
    expect(timingHolds(before, at, new Date('2026-06-03T00:00:00Z'))).toBe(true);
    expect(timingHolds(before, at, new Date('2026-06-10T12:00:00Z'))).toBe(true);
    expect(timingHolds(before, at, new Date('2026-06-12T00:00:00Z'))).toBe(false);
    const after = { timing: 'AFTER' as const, offsetValue: 2, offsetUnit: 'HOUR' as const };
    expect(timingHolds(after, at, new Date('2026-06-10T01:00:00Z'))).toBe(false);
    expect(timingHolds(after, at, new Date('2026-06-10T02:00:00Z'))).toBe(true);
    expect(
      timingHolds({ timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null }, null, at),
    ).toBe(true);
    expect(timingHolds(before, null, at)).toBe(false);
    expect(timingHolds({ timing: 'SCHEDULED', offsetValue: null, offsetUnit: null }, at, at)).toBe(
      false,
    );
  });

  it('keeps quiet hours that wrap midnight, in the firm’s zone', () => {
    const ny = 'America/New_York';
    const night = { start: '21:00', end: '07:00' };
    expect(quietUntil(new Date('2026-07-01T14:00:00Z'), ny, night)).toBeNull();
    expect(quietUntil(new Date('2026-07-01T03:00:00Z'), ny, night)?.toISOString()).toBe(
      '2026-07-01T11:00:00.000Z',
    );
    expect(quietUntil(new Date('2026-07-02T02:00:00Z'), ny, night)?.toISOString()).toBe(
      '2026-07-02T11:00:00.000Z',
    );
    expect(
      quietUntil(new Date('2026-07-01T16:00:00Z'), ny, {
        start: '09:00',
        end: '17:00',
      })?.toISOString(),
    ).toBe('2026-07-01T21:00:00.000Z');
    expect(quietUntil(new Date('2026-07-01T16:00:00Z'), ny, null)).toBeNull();
  });

  it('fills approved merge fields and leaves an unknown one empty', () => {
    expect(
      fill('Hi {{client.firstName}} {{ firm.name }} {{x.y}}!', {
        'client.firstName': 'Jamie',
        'firm.name': 'LVP',
      }),
    ).toBe('Hi Jamie LVP !');
  });
});

describe('loops, stored shapes and templates', () => {
  const node = (
    id: string,
    event: string,
    actions: { type: string; config: Record<string, unknown> }[],
  ) => ({
    id,
    name: id,
    event,
    actions,
  });
  const makesTask = (config: Record<string, unknown> = {}) => [{ type: 'CREATE_TASK', config }];

  it('finds a rule that starts itself, a cycle of two, and a chain that is too long', () => {
    expect(produces(makesTask({ dueInDays: 5 }))).toEqual([]);
    expect(produces(makesTask({ dueInDays: 1 }))).toEqual(['task.overdue']);
    expect(produces(makesTask())).toEqual(['task.overdue']);
    expect(produces([{ type: 'ADD_CLIENT_NOTE', config: {} }])).toEqual([]);
    // A tag action changes tags; an assignment changes the assignee: a rule on that change with
    // that action starts itself (and two such rules would undo each other forever).
    expect(produces([{ type: 'ADD_CLIENT_TAGS', config: {} }])).toEqual(['client.tags_changed']);
    expect(produces([{ type: 'REMOVE_CLIENT_TAGS', config: {} }])).toEqual(['client.tags_changed']);
    expect(produces([{ type: 'ASSIGN_CLIENT', config: {} }])).toEqual([
      'client.assignment_changed',
    ]);
    // A status set by a rule is a status change; a priority starts nothing.
    expect(produces([{ type: 'UPDATE_CLIENT_STATUS', config: {} }])).toEqual([
      'client.status_changed',
    ]);
    expect(produces([{ type: 'UPDATE_CLIENT_PRIORITY', config: {} }])).toEqual([]);
    // A follow-up set is one coming due; an invitation or an approval request starts nothing.
    expect(produces([{ type: 'SCHEDULE_LEAD_FOLLOW_UP', config: {} }])).toEqual([
      'lead.follow_up_due',
    ]);
    expect(produces([{ type: 'INVITE_TO_BOOK', config: {} }])).toEqual([]);
    // A new deadline is one approaching; a service added or a text sent starts nothing.
    expect(produces([{ type: 'CREATE_DEADLINE', config: {} }])).toEqual(['deadline.approaching']);
    expect(produces([{ type: 'ADD_SERVICE', config: {} }])).toEqual([]);
    expect(produces([{ type: 'SEND_CLIENT_SMS', config: {} }])).toEqual([]);
    expect(produces([{ type: 'SEND_RESOURCE', config: {} }])).toEqual([]);
    expect(produces([{ type: 'REQUEST_APPROVAL', config: {} }])).toEqual([]);
    expect(
      loopProblems(
        node('a', 'client.tags_changed', [{ type: 'ADD_CLIENT_TAGS', config: {} }]),
        [],
        3,
      ).map((p) => p.code),
    ).toEqual(['LOOP_RISK']);
    expect(produces([{ type: 'NOTIFY_STAFF', config: {} }])).toEqual([]);
    expect(produces([{ type: 'SEND_INTAKE', config: {} }])).toEqual(['intake.sent', 'intake.due']);
    expect(produces([{ type: 'REQUEST_DOCUMENTS', config: {} }])).toEqual([
      'document.requested',
      'document.request_due',
    ]);
    expect(loopProblems(node('a', 'task.overdue', makesTask()), [], 3).map((p) => p.code)).toEqual([
      'LOOP_RISK',
    ]);
    expect(loopProblems(node('a', 'task.overdue', makesTask({ dueInDays: 9 })), [], 3)).toEqual([]);
    // A makes a task that B starts on, and B makes one that A starts on.
    const cycle = loopProblems(
      node('a', 'task.overdue', makesTask({ dueInDays: 0 })),
      [node('b', 'task.overdue', makesTask({ dueInDays: 0 }))],
      3,
    );
    expect(cycle.map((p) => p.code)).toEqual(['LOOP_RISK']);
    // A rule is not in a loop with itself when it is the one being saved again.
    expect(
      loopProblems(
        node('a', 'client.created', makesTask()),
        [node('a', 'task.overdue', makesTask())],
        3,
      ),
    ).toEqual([]);
  });

  it('stores a definition with the firm’s defaults and reads it back the same', () => {
    const s = stored(
      def({ conditions: [{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }] }),
      { defaultDedupeDays: 9 },
    );
    expect(s.settings).toMatchObject({
      preventDuplicatesDays: 9,
      logAll: true,
      quietHours: null,
      safetyThreshold: null,
    });
    expect(s.actions[0]).toMatchObject({ delayMinutes: 0, dependsOn: null });
    const view = viewOf({
      triggerModule: s.trigger.module,
      triggerEvent: s.trigger.event,
      timing: s.trigger.timing,
      offsetValue: s.trigger.offsetValue,
      offsetUnit: s.trigger.offsetUnit,
      matchMode: s.matchMode,
      conditions: s.conditions,
      actions: s.actions,
      settings: s.settings,
    });
    expect(view.conditions).toEqual([{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }]);
    expect(view.settings.preventDuplicatesDays).toBe(9);
  });

  it('leaves a firm’s own choices, secrets and record ids out of a template', () => {
    const clean = forTemplate(
      def({
        actions: [
          {
            id: 'm',
            type: 'SEND_CLIENT_MESSAGE',
            config: {
              templateId: '01a14c08-b3bc-71b9-8871-3093128ae2be',
              subject: 'Hi',
              body: 'Z'.repeat(48),
            },
          },
          {
            id: 't',
            type: 'CREATE_TASK',
            config: { title: 'x', assigneeUserId: '01a14c08-b3bc-71b9-8871-3093128ae2be' },
          },
        ],
        // Automations Review Two R04: a condition naming a tag or a person is left out.
        conditions: [
          { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
          { field: 'tags', operator: 'INCLUDES', value: ['01a14c08-b3bc-71b9-8871-3093128ae2be'] },
        ],
        settings: { notifyOnFailureUserIds: ['01a14c08-b3bc-71b9-8871-3093128ae2be'] },
      }),
    );
    expect(clean.conditions).toEqual([{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }]);
    expect(clean.actions[0]?.config).toEqual({ subject: 'Hi' });
    expect(clean.actions[1]?.config).toEqual({ title: 'x' });
    expect(clean.settings.notifyOnFailureUserIds).toEqual([]);
    expect(() =>
      forTemplate(
        def({
          actions: [
            {
              id: 'n',
              type: 'ADD_CLIENT_NOTE',
              config: { body: 'For 01a14c08-b3bc-71b9-8871-3093128ae2be' },
            },
          ],
        }),
      ),
    ).toThrow();
  });

  it('leaves a firm’s own records out of an action’s Only if too', () => {
    const id = '01a14c08-b3bc-71b9-8871-3093128ae2be';
    const clean = forTemplate(
      def({
        actions: [
          {
            id: 'n',
            type: 'ADD_CLIENT_NOTE',
            config: { body: 'Hi' },
            onlyIf: [
              { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
              { field: 'tags', operator: 'INCLUDES', value: [id] },
            ],
          },
        ],
      }),
    );
    expect(clean.actions[0]?.onlyIf).toEqual([
      { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
    ]);
    expect(JSON.stringify(clean)).not.toContain(id);
  });
});

describe('who may do what', () => {
  // The grants service as the role guard uses it: a member's own cell, then the role's.
  const grants = (own?: boolean, role = false) =>
    ({
      memberCell: () => Promise.resolve(own),
      canTenant: () => Promise.resolve(role),
    }) as unknown as Parameters<typeof permsOf>[0];
  const rights = (role: string, own?: boolean, row?: boolean) =>
    permsOf(grants(own, row), staff(role), 'u');

  it('lets Owner and Admin do everything, and the others what the guard gives them', async () => {
    for (const role of ['OWNER', 'ADMIN'])
      expect(await rights(role)).toEqual({
        admin: true,
        write: true,
        activate: true,
        export: true,
        manage: true,
      });
    for (const role of ['STAFF', 'TAX_PREPARER', 'READ_ONLY'])
      expect(await rights(role)).toEqual({
        admin: false,
        write: false,
        activate: false,
        export: false,
        manage: false,
      });
    // A custom role or the firm's own grid gives it; the member's own change wins over both.
    expect(await rights('TAX_PREPARER', undefined, true)).toMatchObject({
      admin: false,
      write: true,
      export: true,
    });
    expect((await rights('STAFF', true)).write).toBe(true);
    expect((await rights('MANAGER', false, true)).write).toBe(false);
    expect((await permsOf(grants(true, true), undefined, 'u')).write).toBe(false);
    expect(mayAct('OWNER', 'TASKS')).toBe(true);
    expect(mayAct('STAFF', 'TASKS')).toBe(true);
    expect(mayAct('STAFF', 'PAYROLL')).toBe(false);
    expect(mayAct('READ_ONLY', 'TASKS')).toBe(false);
  });
});

describe('Automations Review 3 R06: rules saved in the first shape', () => {
  it('reads lower-case action types and operators as the codes used today', () => {
    expect(currentActionType('send_email')).toBe('SEND_CLIENT_EMAIL');
    expect(currentActionType('create_task')).toBe('CREATE_TASK');
    expect(currentActionType('ADD_CLIENT_NOTE')).toBe('ADD_CLIENT_NOTE');
    expect(currentActionType('???')).toBe('UNKNOWN_ACTION');
    expect(currentOperator('is')).toBe('IS');
    expect(currentOperator('not_contains')).toBe('NOT_CONTAINS');
    expect(currentOperator('equals')).toBe('IS');
    expect(currentOperator('IS_NOT')).toBe('IS_NOT');
  });

  it('checks an older condition the same way as a new one', () => {
    const fields = { 'client.type': 'BUSINESS' };
    const old = { field: 'client.type', operator: 'is' as never, value: 'BUSINESS' };
    expect(conditionHolds(fields, old)).toBe(true);
    expect(conditionHolds(fields, { ...old, value: 'INDIVIDUAL' })).toBe(false);
  });
});

describe('Automations Review 3 R24: a template saved in the first shape exports', () => {
  // The first shape's Create task named its task template `templateId` (synthetic ids).
  const first = {
    triggerModule: 'COMPLIANCE_DEADLINES',
    triggerEvent: 'deadline.approaching',
    timing: 'BEFORE',
    offsetValue: 14,
    offsetUnit: 'DAY',
    matchMode: 'ALL',
    conditions: [{ field: 'client.type', operator: 'is', value: 'BUSINESS' }],
    actions: [
      {
        id: 'a1',
        type: 'create_task',
        config: { templateId: '00000000-0000-4000-8000-0000000000a1' },
      },
      { id: 'a2', type: 'send_email', config: { template: 'Estimated Tax Reminder', old: 1 } },
    ],
    settings: { logAll: true, notifyOnFailure: true, preventDuplicatesDays: 7 },
  } as unknown as Parameters<typeof viewOf>[0];

  it('reads the task template under today’s name, so the engine still applies it', () => {
    const view = viewOf(first);
    expect(view.actions[0]).toMatchObject({
      type: 'CREATE_TASK',
      config: { taskTemplateId: '00000000-0000-4000-8000-0000000000a1' },
    });
    expect(view.actions[0]?.config).not.toHaveProperty('templateId');
  });

  it('leaves the firm’s task template and settings the action no longer has out of the file', () => {
    const t = forTemplate(defOf(viewOf(first)));
    expect(t.actions.map((a) => [a.type, a.config])).toEqual([
      ['CREATE_TASK', {}],
      ['SEND_CLIENT_EMAIL', {}],
    ]);
    expect(t.conditions).toEqual([{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }]);
  });

  it('still refuses a record id typed into an action’s own text', () => {
    const typed = {
      ...first,
      actions: [
        {
          id: 'a1',
          type: 'CREATE_TASK',
          config: { title: 'Call 00000000-0000-4000-8000-0000000000a2' },
        },
      ],
    } as unknown as Parameters<typeof viewOf>[0];
    expect(() => forTemplate(defOf(viewOf(typed)))).toThrow();
  });
});

describe('Automations Review 3 R03: provider events, QuickBooks first (#81, Dec 26)', () => {
  const choices = () =>
    eventOf(PROVIDER_EVENT)?.conditionFields.find((f) => f.field === 'providerEventType')?.options;

  it('is hidden until an adapter lists an event, and names each provider as Integrations does', () => {
    try {
      setProviderEventTypes([]);
      expect(eventOf(PROVIDER_EVENT)).toBeUndefined();
      setProviderEventTypes([
        { type: 'invoice.paid', label: 'Invoice paid', provider: 'quickbooks' },
      ]);
      expect(choices()).toEqual([
        { value: 'invoice.paid', label: 'Invoice paid (QuickBooks Online)' },
      ]);
      // The same event from two apps is one choice naming both; a code it can't take is dropped.
      setProviderEventTypes([
        { type: 'invoice.paid', label: 'Invoice paid', provider: 'quickbooks' },
        { type: 'invoice.paid', label: 'Paid', provider: 'xero' },
        { type: 'Invoice Paid!', label: 'Not a code', provider: 'xero' },
      ]);
      expect(choices()).toEqual([
        { value: 'invoice.paid', label: 'Invoice paid (QuickBooks Online, Xero)' },
      ]);
    } finally {
      setProviderEventTypes([]);
    }
  });
});

describe('Automations Review 3 R03: the custom triggers under Custom too (#81, Dec 26)', () => {
  it('offers the firm’s own triggers under Custom, keeping their own module, and no other', () => {
    const also = EVENTS.filter((e) => e.alsoIn.length > 0);
    expect(also.map((e) => [e.code, e.module, e.alsoIn])).toEqual([
      ['client.on_date', 'CLIENTS', ['CUSTOM']],
      ['client.custom_field_changed', 'CLIENTS', ['CUSTOM']],
      ['client.custom_event', 'CLIENTS', ['CUSTOM']],
    ]);
  });
});
