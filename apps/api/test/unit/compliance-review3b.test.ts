// Unit tests of Compliance & Deadlines Review 3 (firmivra-team #91, part 2): the four due dates.
import { describe, expect, it } from 'vitest';
import {
  changePreviewOf,
  dueDatesOf,
  type DueDateFields,
  headerOf as headerFactsOf,
  judgedDueOn,
  type HeaderFields,
  nextActionOf,
  riskReasonsOf,
} from '../../src/compliance/compliance-overview.js';
import { manualChecksOf, ruleInputsOf } from '../../src/compliance/compliance-explain.js';
import { targetsOf } from '../../src/compliance/compliance-targets.js';
import { parseDay } from '../../src/compliance/compliance.shared.js';

const d = parseDay;
const fields = (over: Partial<DueDateFields> = {}): DueDateFields => ({
  statutoryDueOn: null,
  dueOn: d('2031-07-08'),
  extensionFiledOn: null,
  extendedDueOn: null,
  paymentDueOn: null,
  source: 'GOVERNMENT',
  recurrence: null,
  ...over,
});

describe('D05: dueDatesOf', () => {
  it('keeps the entered date as the original and moves nothing on a business day', () => {
    expect(dueDatesOf(fields())).toEqual({
      original: { date: '2031-07-08', basis: 'ENTERED' },
      adjusted: { date: null, movedFor: null, applies: true },
      extendedFiling: { date: null, filedOn: null },
      payment: { date: null, filingExtensionDoesNotApply: false },
    });
  });

  it('prefers the statutory date and moves a Saturday or a Sunday to the Monday', () => {
    const saturday = dueDatesOf(
      fields({ statutoryDueOn: d('2031-03-15'), dueOn: d('2031-03-20') }),
    );
    expect(saturday.original).toEqual({ date: '2031-03-15', basis: 'STATUTORY' });
    expect(saturday.adjusted).toEqual({ date: '2031-03-17', movedFor: 'WEEKEND', applies: true });
    expect(dueDatesOf(fields({ dueOn: d('2031-03-16') })).adjusted).toEqual({
      date: '2031-03-17',
      movedFor: 'WEEKEND',
      applies: true,
    });
  });

  it('moves a federal holiday, and a holiday weekend past the observed day', () => {
    expect(dueDatesOf(fields({ dueOn: d('2031-07-04') })).adjusted).toEqual({
      date: '2031-07-07',
      movedFor: 'HOLIDAY',
      applies: true,
    });
    // 2027-07-04 is a Sunday, observed Monday the 5th: the next business day is the 6th.
    expect(dueDatesOf(fields({ dueOn: d('2027-07-04') })).adjusted).toEqual({
      date: '2027-07-06',
      movedFor: 'WEEKEND',
      applies: true,
    });
  });

  it('never moves a firm date, nor one whose recurring schedule keeps it as is', () => {
    const still = { date: null, movedFor: null, applies: false };
    const saturday = d('2031-03-15');
    expect(dueDatesOf(fields({ source: 'FIRM', dueOn: saturday })).adjusted).toEqual(still);
    expect(
      dueDatesOf(fields({ dueOn: saturday, recurrence: { holidayRule: 'NONE' } })).adjusted,
    ).toEqual(still);
    // A firm's own schedule set to move off weekends does.
    expect(
      dueDatesOf(
        fields({
          source: 'FIRM',
          dueOn: saturday,
          recurrence: { holidayRule: 'NEXT_BUSINESS_DAY' },
        }),
      ).adjusted.date,
    ).toBe('2031-03-17');
  });

  it('keeps the payment date apart from a filing extension', () => {
    const dates = dueDatesOf(
      fields({
        extensionFiledOn: d('2031-04-01'),
        extendedDueOn: d('2031-10-15'),
        paymentDueOn: d('2031-04-15'),
      }),
    );
    expect(dates.extendedFiling).toEqual({ date: '2031-10-15', filedOn: '2031-04-01' });
    expect(dates.payment).toEqual({ date: '2031-04-15', filingExtensionDoesNotApply: true });
    expect(dueDatesOf(fields({ extendedDueOn: d('2031-10-15') })).payment).toEqual({
      date: null,
      filingExtensionDoesNotApply: false,
    });
  });
});

const header = (over: Partial<HeaderFields> = {}): HeaderFields => ({
  ...fields(),
  status: 'UPCOMING',
  assignedUserId: 'f0000000-0000-4000-8000-000000000001',
  reminders: [],
  ...over,
});

/** The header as the overview sends it, for a firm with no lead times. */
const headerOf = (h: HeaderFields, today: string) => ({
  ...targetsOf(
    { ...h, type: 'TAX_FILING' },
    { payrollDays: 0, taxPaymentDays: 0, taxPaymentCutoff: null },
    { today, time: '12:00' },
  ),
  ...headerFactsOf(h, today),
});

describe('Red-N1: headerOf', () => {
  it('puts the adjusted date first and the firm date apart as the internal target', () => {
    // Statutory Saturday 2031-03-15 (official Monday the 17th); the firm works to the 10th.
    const h = headerOf(
      header({ statutoryDueOn: d('2031-03-15'), dueOn: d('2031-03-10') }),
      '2031-03-01',
    );
    expect(h.officialDueOn).toBe('2031-03-17');
    expect(h.internalTarget).toMatchObject({ on: '2031-03-10', basis: 'FIRM_DATE' });
    expect(h.dueDates.original.date).toBe('2031-03-15');
  });

  it('makes the extended filing date official and leaves no separate target', () => {
    const h = headerOf(
      header({
        dueOn: d('2031-04-15'),
        extendedDueOn: d('2031-10-15'),
        extensionFiledOn: d('2031-04-01'),
      }),
      '2031-05-01',
    );
    expect(h.officialDueOn).toBe('2031-10-15');
    expect(h.internalTarget).toBeNull();
    expect(h.nextAction).toBe('START_WORK');
  });

  it('takes a weekend original for no internal target and judges it by the official date', () => {
    const saturday = header({ statutoryDueOn: d('2031-03-15'), dueOn: d('2031-03-15') });
    const on = (day: string) => headerOf(saturday, day);
    expect(on('2031-03-10')).toMatchObject({
      officialDueOn: '2031-03-17',
      internalTarget: null,
    });
    // Sunday the 16th and Monday the 17th are not past due; Tuesday is.
    expect(on('2031-03-16').nextAction).toBe('START_WORK');
    expect(on('2031-03-17').nextAction).toBe('START_WORK');
    expect(on('2031-03-18').nextAction).toBe('FILE_OR_EXTEND');
    expect(judgedDueOn(saturday)).toBe('2031-03-17');
    // A date the firm chose is still its own target, and past due after it.
    const chosen = header({ statutoryDueOn: d('2031-03-15'), dueOn: d('2031-03-10') });
    expect(judgedDueOn(chosen)).toBe('2031-03-10');
    // A firm deadline on a Saturday is due that day.
    expect(
      headerOf(header({ source: 'FIRM', dueOn: d('2031-03-15') }), '2031-03-16'),
    ).toMatchObject({
      officialDueOn: '2031-03-15',
      internalTarget: null,
      nextAction: 'FILE_OR_EXTEND',
    });
  });

  it('has no internal target when the firm works to the official date', () => {
    expect(headerOf(header(), '2031-07-01').internalTarget).toBeNull();
  });

  it('picks the earliest reminder still to come, from the firm day', () => {
    const reminders = [
      { daysBefore: 30, inApp: true, channels: [] },
      { daysBefore: 7, inApp: false, channels: ['EMAIL' as const] },
      { daysBefore: 1, inApp: true, channels: ['SMS' as const] },
    ];
    // Due 2031-07-08: reminders on 06-08, 07-01 and 07-07.
    expect(headerOf(header({ reminders }), '2031-06-30').nextReminder).toEqual({
      on: '2031-07-01',
      daysBefore: 7,
      inApp: false,
      channels: ['EMAIL'],
    });
    // The reminder day itself still counts; the day after, the next one is due.
    expect(headerOf(header({ reminders }), '2031-07-01').nextReminder?.on).toBe('2031-07-01');
    expect(headerOf(header({ reminders }), '2031-07-02').nextReminder?.on).toBe('2031-07-07');
    expect(headerOf(header({ reminders }), '2031-07-08').nextReminder).toBeNull();
    expect(
      headerOf(header({ reminders, status: 'COMPLETED' }), '2031-06-01').nextReminder,
    ).toBeNull();
  });

  it('follows the firm day across midnight: due today is not past due until the next day', () => {
    const due = header({ dueOn: d('2031-07-08') });
    expect(headerOf(due, '2031-07-08').nextAction).toBe('START_WORK');
    expect(headerOf(due, '2031-07-09').nextAction).toBe('FILE_OR_EXTEND');
  });
});

describe('Red-N1 / N2: nextActionOf', () => {
  const base = { status: 'UPCOMING' as const, assignedUserId: 'u', effectiveDue: '2031-07-08' };
  it('orders the next steps by urgency', () => {
    expect(
      nextActionOf({ ...base, status: 'WAITING_ON_CLIENT', assignedUserId: null }, '2031-07-09'),
    ).toBe('FILE_OR_EXTEND');
    expect(
      nextActionOf({ ...base, status: 'WAITING_ON_CLIENT', assignedUserId: null }, '2031-07-01'),
    ).toBe('FOLLOW_UP_CLIENT');
    expect(nextActionOf({ ...base, assignedUserId: null }, '2031-07-01')).toBe('ASSIGN_OWNER');
    expect(nextActionOf(base, '2031-07-01')).toBe('START_WORK');
    expect(nextActionOf({ ...base, status: 'IN_PROGRESS' }, '2031-07-01')).toBe('FINISH_WORK');
    for (const status of ['COMPLETED', 'NOT_APPLICABLE', 'CANCELLED'] as const) {
      expect(nextActionOf({ ...base, status }, '2031-07-09')).toBe('NONE');
    }
  });
});

describe('Red-N2: riskReasonsOf', () => {
  const row = (over: Partial<Parameters<typeof riskReasonsOf>[0]> = {}) => ({
    status: 'UPCOMING' as const,
    daysUntilDue: 3,
    assignedTo: { userId: 'f0000000-0000-4000-8000-000000000001', name: 'Fake Owner' },
    priority: 'MEDIUM' as const,
    ...over,
  });
  it('names every reason, overdue first, and none for an assigned, ordinary one', () => {
    expect(riskReasonsOf(row(), 7)).toEqual([]);
    expect(riskReasonsOf(row({ daysUntilDue: -1 }), 7)).toEqual(['OVERDUE']);
    expect(
      riskReasonsOf(
        row({ daysUntilDue: -2, status: 'WAITING_ON_CLIENT', assignedTo: null, priority: 'HIGH' }),
        7,
      ),
    ).toEqual(['OVERDUE', 'BLOCKED', 'UNASSIGNED', 'HIGH_PRIORITY']);
  });
  it('counts the other reasons only inside the At Risk window, and never a closed deadline', () => {
    expect(riskReasonsOf(row({ assignedTo: null, daysUntilDue: 7 }), 7)).toEqual(['UNASSIGNED']);
    expect(riskReasonsOf(row({ assignedTo: null, daysUntilDue: 8 }), 7)).toEqual([]);
    expect(riskReasonsOf(row({ daysUntilDue: -5, status: 'COMPLETED' }), 7)).toEqual([]);
  });
});

describe('Red-N3: ruleInputsOf and manualChecksOf', () => {
  const rule = {
    excludeStatuses: [],
    entityTypes: [],
    states: [],
    services: [],
    priorYearLiabilityOverCents: null,
    criteria: {},
    countsFrom: null,
  };
  const client = {
    id: 'c0000000-0000-4000-8000-000000000001',
    status: 'ACTIVE',
    accountType: 'BUSINESS',
    entityType: null,
    state: null,
    services: [],
    priorYearTaxLiabilityCents: null,
    priorYearTaxYear: null,
    fiscalYearEndMonth: null,
    fiscalYearEndDay: null,
  };
  it('lists only the fields the rule has a condition on, with the client value or null', () => {
    expect(ruleInputsOf(rule, client)).toEqual([]);
    const inputs = ruleInputsOf(
      {
        ...rule,
        excludeStatuses: ['INACTIVE'],
        services: ['ANNUAL_TAX'],
        priorYearLiabilityOverCents: 100_000,
        criteria: { fiscalYearEndMonth: 6, liabilityTaxYear: 2030 },
      },
      { ...client, services: ['ANNUAL_TAX', 'PAYROLL'], priorYearTaxLiabilityCents: 250_000 },
    );
    expect(inputs.map((i) => [i.field, i.ruleAsks, i.clientValue])).toEqual([
      ['CLIENT_STATUS', 'Not Inactive', 'Active'],
      ['SERVICES', 'One of: Annual Tax', 'Annual Tax, Payroll'],
      ['PRIOR_YEAR_LIABILITY', 'Over $1,000', '$2,500'],
      ['LIABILITY_TAX_YEAR', '2030', null],
      ['FISCAL_YEAR_END', 'June', null],
    ]);
    expect(inputs.find((i) => i.field === 'SERVICES')?.updateAt.href).toBe(
      `/clients/${client.id}/services`,
    );
  });
  it('lists the fiscal year-end a date counts from, missing for a business only', () => {
    const counted = { ...rule, countsFrom: { monthsAfterYearEnd: 3, day: 15 } };
    const [missing] = ruleInputsOf(counted, client);
    expect(missing).toMatchObject({
      field: 'FISCAL_YEAR_END',
      ruleAsks: 'The year-end the due date counts from (day 15, 3 months after)',
      clientValue: null,
      updateAt: {
        label: 'Edit Client > Fiscal year end',
        href: `/clients/${client.id}?edit=1`,
      },
    });
    expect(ruleInputsOf(counted, { ...client, accountType: 'INDIVIDUAL' })[0]?.clientValue).toBe(
      'None saved: the calendar year is used',
    );
    expect(
      ruleInputsOf(counted, { ...client, fiscalYearEndMonth: 6, fiscalYearEndDay: 30 })[0]
        ?.clientValue,
    ).toBe('June 30');
  });
  it('leaves the conditions the records cannot answer to staff', () => {
    expect(
      manualChecksOf({ fiscalYearEndMonth: 6, election: 'S', payrollRegistered: true }),
    ).toEqual(['election', 'payrollRegistered']);
  });
});

describe('Red-N4: changePreviewOf', () => {
  const current = {
    source: 'GOVERNMENT' as const,
    dueOn: d('2031-04-15'),
    extendedDueOn: null,
    statutoryDueOn: d('2031-04-15'),
    paymentDueOn: null,
    reminders: [{ daysBefore: 3 }],
    tasks: [
      { id: 't1', title: 'Prepare return', dueOn: d('2031-04-15') },
      { id: 't2', title: 'Collect documents', dueOn: d('2031-04-01') },
    ],
    recurrence: { id: 'r1', name: 'Fake annual return' },
  };
  it('marks each date and reminder as changing, staying, added or removed', () => {
    const p = changePreviewOf(current, {
      dueOn: '2031-04-15',
      paymentDueOn: '2031-04-30',
      reminders: [{ daysBefore: 3 }],
    });
    expect(p.dates.map((x) => x.change)).toEqual(['STAYS', 'STAYS', 'ADDED']);
    expect(p.reminders).toEqual([
      { daysBefore: 3, before: '2031-04-12', after: '2031-04-12', change: 'STAYS' },
    ]);
    expect(p.recurrence).toEqual({ id: 'r1', name: 'Fake annual return' });
  });
  it('flags the tasks due on the current due date, which keep their dates until chosen', () => {
    const p = changePreviewOf(current, {
      dueOn: '2031-04-18',
      paymentDueOn: null,
      reminders: [],
    });
    expect(p.dates[0]).toEqual({
      field: 'DUE',
      before: '2031-04-15',
      after: '2031-04-18',
      change: 'CHANGES',
    });
    expect(p.reminders).toEqual([
      { daysBefore: 3, before: '2031-04-12', after: null, change: 'REMOVED' },
    ]);
    expect(p.remindersCountFrom).toEqual({ field: 'DUE', on: '2031-04-18' });
    expect(p.tasks).toEqual([
      { id: 't1', title: 'Prepare return', dueOn: '2031-04-15', followsDueDate: true },
      { id: 't2', title: 'Collect documents', dueOn: '2031-04-01', followsDueDate: false },
    ]);
  });
  it('says the old due date becomes the statutory one of a government deadline without one', () => {
    const bare = { ...current, statutoryDueOn: null };
    const next = { paymentDueOn: null, reminders: [] };
    const statutory = (
      from: Parameters<typeof changePreviewOf>[0],
      body: Pick<Parameters<typeof changePreviewOf>[1], 'dueOn' | 'source'>,
    ) => changePreviewOf(from, { ...next, ...body }).dates[1];
    expect(statutory(bare, { dueOn: '2031-04-18' })).toEqual({
      field: 'STATUTORY',
      before: null,
      after: '2031-04-15',
      change: 'ADDED',
    });
    // Not moved, or a firm deadline (by the source the edit saves): there is none.
    expect(statutory(bare, { dueOn: '2031-04-15' })?.after).toBeNull();
    expect(statutory(bare, { dueOn: '2031-04-18', source: 'FIRM' })?.after).toBeNull();
    expect(
      statutory({ ...bare, source: 'FIRM' }, { dueOn: '2031-04-18', source: 'GOVERNMENT' })?.after,
    ).toBe('2031-04-15');
  });
  it('warns when the new due date is after the extended filing date', () => {
    const extended = { ...current, extendedDueOn: d('2031-10-15') };
    const late = (dueOn: string, from: typeof extended | typeof current = extended) =>
      changePreviewOf(from, { dueOn, paymentDueOn: null, reminders: [] }).dueAfterExtended;
    expect(late('2031-10-16')).toBe(true);
    expect(late('2031-10-15')).toBe(false);
    expect(late('2031-10-16', current)).toBe(false);
  });
  it('counts the reminders from the extended filing date, which a due-date edit does not move', () => {
    const p = changePreviewOf(
      { ...current, extendedDueOn: d('2031-10-15') },
      {
        dueOn: '2031-04-18',
        paymentDueOn: null,
        reminders: [{ daysBefore: 3 }],
      },
    );
    expect(p.remindersCountFrom).toEqual({ field: 'EXTENDED', on: '2031-10-15' });
    expect(p.reminders).toEqual([
      { daysBefore: 3, before: '2031-10-12', after: '2031-10-12', change: 'STAYS' },
    ]);
  });
});
