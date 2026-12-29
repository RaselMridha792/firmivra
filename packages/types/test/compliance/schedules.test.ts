// Compliance & Deadlines Review 3 (firmivra-team #91): schedules by service (D01), the intake
// question that feeds them and the Send Reminder Now request.
import { describe, expect, it } from 'vitest';
import {
  ApiRequestError,
  createComplianceClient,
  createMySchedulesClient,
  effectiveSchedule,
  INTAKE_FORMS,
  scheduledDayFor,
  SendReminderNowRequest,
  SERVICE_SCHEDULE_FIELD,
  SERVICE_SCHEDULE_OPTIONS,
  ServiceSchedule,
  serviceScheduleOfAnswer,
  serviceScheduleText,
  serviceTargetOn,
} from '../../src/index.js';

const monthly = (dayOfMonth: number): ServiceSchedule => ({ cadence: 'MONTHLY', dayOfMonth });
const id = '019a0000-0000-7000-8000-000000000001';

describe('D01: the target date', () => {
  it('is the scheduled day of the due date’s period', () => {
    expect(serviceTargetOn(monthly(10), '2031-05-20')).toBe('2031-05-10');
    expect(serviceTargetOn({ cadence: 'QUARTERLY', dayOfMonth: 15 }, '2031-06-30')).toBe(
      '2031-04-15',
    );
    expect(serviceTargetOn({ cadence: 'SEMI_ANNUAL', dayOfMonth: 1 }, '2031-12-31')).toBe(
      '2031-07-01',
    );
    expect(serviceTargetOn({ cadence: 'ANNUAL', dayOfMonth: 31 }, '2031-04-15')).toBe('2031-01-31');
  });

  it('is never after the official due date', () => {
    expect(scheduledDayFor(monthly(25), '2031-05-20')).toBe('2031-05-25');
    expect(serviceTargetOn(monthly(25), '2031-05-20')).toBe('2031-05-20');
    expect(serviceTargetOn(monthly(20), '2031-05-20')).toBe('2031-05-20');
  });

  it('takes the last day of a shorter month, leap years included', () => {
    expect(serviceTargetOn(monthly(31), '2031-02-28')).toBe('2031-02-28');
    expect(scheduledDayFor(monthly(30), '2032-02-10')).toBe('2032-02-29');
    expect(scheduledDayFor(monthly(31), '2031-04-01')).toBe('2031-04-30');
  });

  it('refuses a day outside the month and an unknown cadence', () => {
    for (const dayOfMonth of [0, 32, 1.5]) {
      expect(ServiceSchedule.safeParse(monthly(dayOfMonth)).success).toBe(false);
    }
    expect(ServiceSchedule.safeParse({ cadence: 'WEEKLY', dayOfMonth: 1 }).success).toBe(false);
  });

  it('reads in plain words', () => {
    expect(serviceScheduleText(monthly(1))).toBe('Monthly, by the 1st of every month');
    expect(serviceScheduleText(monthly(22))).toBe('Monthly, by the 22nd of every month');
    expect(serviceScheduleText({ cadence: 'QUARTERLY', dayOfMonth: 13 })).toBe(
      'Quarterly, by the 13th of January, April, July and October',
    );
    expect(serviceScheduleText({ cadence: 'ANNUAL', dayOfMonth: 31 })).toBe(
      'Once a year, by the last day of January',
    );
  });
});

describe('D01: which schedule counts', () => {
  const all = {
    portal: monthly(1),
    client: monthly(2),
    intake: monthly(3),
    firmDefault: monthly(4),
  };
  it('portal, then the client’s, then intake, then the firm default, then the authority', () => {
    expect(effectiveSchedule(all)).toEqual({ source: 'PORTAL', schedule: monthly(1) });
    expect(effectiveSchedule({ ...all, portal: null }).source).toBe('CLIENT');
    expect(effectiveSchedule({ ...all, portal: null, client: null }).source).toBe('INTAKE');
    const firm = { ...all, portal: null, client: null, intake: null };
    expect(effectiveSchedule(firm)).toEqual({ source: 'FIRM_DEFAULT', schedule: monthly(4) });
    expect(effectiveSchedule({ ...firm, firmDefault: null })).toEqual({
      source: 'AUTHORITY',
      schedule: null,
    });
  });
});

describe('D01: the intake question', () => {
  it('is asked once, optionally, by every built-in form', () => {
    for (const [key, form] of Object.entries(INTAKE_FORMS)) {
      const fields = form.steps.flatMap((s) => s.sections.flatMap((x) => x.fields));
      const asked = fields.filter((x) => x.key === SERVICE_SCHEDULE_FIELD);
      expect([key, asked.length, asked[0]?.required, asked[0]?.type]).toEqual([
        key,
        1,
        false,
        'select',
      ]);
    }
  });

  it('every answer names a schedule that reads as its label', () => {
    for (const [code, label] of Object.entries(SERVICE_SCHEDULE_OPTIONS)) {
      expect(serviceScheduleText(serviceScheduleOfAnswer(code)!)).toBe(label);
    }
    expect(serviceScheduleOfAnswer('SEMI_ANNUAL_15')).toEqual({
      cadence: 'SEMI_ANNUAL',
      dayOfMonth: 15,
    });
  });

  it('anything else names none', () => {
    for (const answer of [undefined, null, '', 'MONTHLY_7', 'toString', 5, ['MONTHLY_5']]) {
      expect(serviceScheduleOfAnswer(answer)).toBeNull();
    }
  });
});

describe('the clients', () => {
  const seen: [string, unknown][] = [];
  const request = ((_schema: unknown, path: string, init?: unknown) => {
    seen.push([path, init]);
    return Promise.resolve({});
  }) as never;

  it('sends each call to its path', async () => {
    const firm = createComplianceClient(request);
    const mine = createMySchedulesClient(request, 'lvp');
    await firm.saveClientSchedule(id, id, monthly(5));
    await firm.removeFirmSchedule(id);
    await firm.useDefaultReminders(id);
    await firm.sendReminderNow(id, { requestId: id, staffUserId: id, clientAccountId: null });
    await mine.save(id, monthly(5));
    expect(seen).toEqual([
      [`/business/clients/${id}/compliance/schedules/${id}`, { method: 'PUT', body: monthly(5) }],
      [`/business/compliance/service-schedules/${id}`, { method: 'DELETE' }],
      [`/business/compliance/deadlines/${id}/reminders`, { method: 'DELETE' }],
      [
        `/business/compliance/deadlines/${id}/reminder-now`,
        { method: 'POST', body: { requestId: id, staffUserId: id, clientAccountId: null } },
      ],
      [`/portal/lvp/me/compliance/schedules/${id}`, { method: 'PUT', body: monthly(5) }],
    ]);
  });

  it('refuses bad input before anything is sent', async () => {
    seen.length = 0;
    await expect(
      createComplianceClient(request).saveFirmSchedule('x', monthly(5)),
    ).rejects.toBeInstanceOf(ApiRequestError);
    expect(seen).toEqual([]);
    // Whether the client is included is always said, never assumed.
    expect(SendReminderNowRequest.safeParse({ requestId: id, staffUserId: id }).success).toBe(
      false,
    );
  });
});
