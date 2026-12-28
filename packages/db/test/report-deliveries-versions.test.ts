// Reports Review 3 rows 02, 03, 14 and 17 (fir86_report_*): canceled runs and occurrences,
// deliveries per recipient and channel, custom schedules, and add-only definition versions.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { r39Fixtures } from './r39-fixtures.js';

const urls = inject('dbUrls');
const { A, B, as, setup, close, outcome } = r39Fixtures(urls);
const now = new Date();
let report = '';
let schedule = '';

const definition = (f = A, data: object = {}) =>
  as(f).reportDefinition.create({
    data: {
      businessId: f.id,
      category: 'FINANCIAL',
      dataSource: 'invoices_payments',
      name: 'Revenue',
      columns: ['client_name', 'amount'],
      datePreset: 'this_year',
      ownerUserId: f.owner,
      ...data,
    } as never,
  });
const sched = (data: object = {}) =>
  as(A).reportSchedule.create({
    data: {
      businessId: A.id,
      definitionId: report,
      name: 'Every two weeks',
      frequency: 'CUSTOM',
      intervalCount: 2,
      intervalUnit: 'WEEK',
      startsOn: new Date('2026-12-28'),
      runTime: new Date('1970-01-01T08:00:00Z'),
      timezone: 'America/New_York',
      datePreset: 'previous_week',
      formats: ['CSV'],
      ownerUserId: A.owner,
      ...data,
    } as never,
  });
const run = (data: object = {}) =>
  as(A).reportRun.create({
    data: {
      businessId: A.id,
      definitionId: report,
      scheduleId: schedule,
      kind: 'SCHEDULED',
      format: 'CSV',
      ...data,
    } as never,
  });
const delivery = (runId: string, data: object = {}, f = A) =>
  as(f).reportDelivery.create({
    data: {
      businessId: f.id,
      runId,
      recipientUserId: f.owner,
      channel: 'EMAIL',
      ...data,
    } as never,
  });
const version = (data: object = {}, f = A) =>
  as(f).reportDefinitionVersion.create({
    data: {
      businessId: f.id,
      definitionId: report,
      version: 1,
      name: 'Revenue',
      definition: { columns: ['amount'] },
      ...data,
    } as never,
  });

beforeAll(async () => {
  await setup();
  report = (await definition()).id;
  schedule = (await sched()).id;
});
afterAll(close);

describe('custom schedules', () => {
  it('need a count, a unit and a start date, and no day field', async () => {
    for (const bad of [
      { intervalCount: null },
      { intervalUnit: null },
      { startsOn: null },
      { intervalCount: 0 },
      { intervalCount: 53 },
      { weekday: 1 },
      { dayOfMonth: 1 },
    ]) {
      expect(await outcome(sched(bad))).toMatch(/report_schedules_values/);
    }
    expect(await outcome(sched({ intervalCount: 52, intervalUnit: 'MONTH' }))).toBe('ok');
  });
  it('are the only ones with an interval', async () => {
    const daily = { frequency: 'DAILY', intervalCount: null, intervalUnit: null, startsOn: null };
    expect(await outcome(sched(daily))).toBe('ok');
    expect(await outcome(sched({ ...daily, startsOn: now }))).toMatch(/report_schedules_values/);
    expect(await outcome(sched({ ...daily, intervalCount: 2 }))).toMatch(/report_schedules_values/);
  });
});

describe('runs', () => {
  it('happen once per occurrence; a run nobody scheduled has none', async () => {
    const scheduledFor = new Date('2026-12-28T13:00:00Z');
    expect(await outcome(run({ scheduledFor }))).toBe('ok');
    expect(await outcome(run({ scheduledFor }))).toMatch(/Unique constraint/);
    expect(await outcome(run())).toBe('ok');
    expect(await outcome(run())).toBe('ok');
    expect(await outcome(run({ scheduledFor, scheduleId: null, kind: 'EXPORT' }))).toMatch(
      /report_runs_values/,
    );
  });
  it('are canceled with a time, and then never change', async () => {
    const r = await run();
    const update = (data: object) => outcome(as(A).reportRun.update({ where: { id: r.id }, data }));
    expect(await update({ status: 'CANCELED', finishedAt: now })).toMatch(/report_runs_values/);
    expect(await update({ canceledAt: now })).toMatch(/report_runs_values/);
    expect(await update({ canceledByUserId: A.owner })).toMatch(/report_runs_values/);
    const canceled = { status: 'CANCELED', finishedAt: now, canceledAt: now };
    expect(await update({ ...canceled, canceledByUserId: B.owner })).toMatch(/Foreign key/);
    expect(await update({ ...canceled, canceledByUserId: A.owner })).toBe('ok');
    expect(await update({ status: 'RUNNING', finishedAt: null, canceledAt: null })).toMatch(
      /REPORT_RUN_FINISHED/,
    );
  });
});

describe('deliveries', () => {
  it('are one per run, recipient and channel, to a member of the same firm', async () => {
    const r = (await run()).id;
    expect(await outcome(delivery(r))).toBe('ok');
    expect(await outcome(delivery(r))).toMatch(/Unique constraint/);
    expect(await outcome(delivery(r, { channel: 'IN_APP' }))).toBe('ok');
    const other = (await run()).id;
    expect(await outcome(delivery(other, { recipientUserId: B.owner }))).toMatch(/Foreign key/);
  });
  it('say Delivered only with proof, and each status has its time', async () => {
    const d = await delivery((await run()).id);
    const update = (data: object) =>
      outcome(as(A).reportDelivery.update({ where: { id: d.id }, data }));
    const refused = /report_deliveries_values/;
    expect(await update({ status: 'SENT' })).toMatch(refused);
    expect(await update({ status: 'FAILED' })).toMatch(refused);
    expect(await update({ status: 'FAILED', failedAt: now, errorCode: 'Bad Address!' })).toMatch(
      refused,
    );
    expect(await update({ status: 'CANCELED' })).toMatch(refused);
    // A failed attempt goes back to the queue and keeps its code.
    expect(await update({ status: 'FAILED', failedAt: now, errorCode: 'provider_error' })).toBe(
      'ok',
    );
    expect(await update({ status: 'QUEUED', attempts: 1 })).toBe('ok');
    expect(await update({ status: 'SENT', sentAt: now, attempts: 2 })).toBe('ok');
    expect(await update({ deliveredAt: now })).toMatch(refused);
    expect(await update({ status: 'DELIVERED', deliveredAt: now })).toMatch(refused);
    expect(
      await update({ status: 'DELIVERED', deliveredAt: now, providerMessageId: 'msg-1' }),
    ).toBe('ok');
  });
  it('are kept, never deleted', async () => {
    expect(await outcome(as(A).reportDelivery.deleteMany())).toMatch(/permission denied/);
  });
});

describe('definition versions', () => {
  it('are numbered per report, and a restore names an earlier one', async () => {
    expect(await outcome(version())).toBe('ok');
    expect(await outcome(version())).toMatch(/Unique constraint/);
    const refused = /report_definition_versions_values/;
    expect(await outcome(version({ version: 0 }))).toMatch(refused);
    expect(await outcome(version({ version: 2, restoredFromVersion: 2 }))).toMatch(refused);
    expect(await outcome(version({ version: 2, definition: [] }))).toMatch(refused);
    expect(await outcome(version({ version: 2, savedByUserId: B.owner }))).toMatch(/Foreign key/);
    expect(
      await outcome(version({ version: 2, restoredFromVersion: 1, savedByUserId: A.owner })),
    ).toBe('ok');
  });
  it('are only ever added', async () => {
    const versions = as(A).reportDefinitionVersion;
    expect(await outcome(versions.updateMany({ data: { name: 'X' } }))).toMatch(
      /permission denied/,
    );
    expect(await outcome(versions.deleteMany())).toMatch(/permission denied/);
  });
});

describe('row-level security', () => {
  it("hides another firm's rows and refuses links across firms", async () => {
    const r = (await run()).id;
    await delivery(r);
    expect(await as(A).reportDelivery.count()).toBeGreaterThan(0);
    expect(await as(A).reportDefinitionVersion.count()).toBeGreaterThan(0);
    expect(await as(B).reportDelivery.findMany()).toEqual([]);
    expect(await as(B).reportDefinitionVersion.findMany()).toEqual([]);
    expect((await as(B).reportDelivery.updateMany({ data: { attempts: 9 } })).count).toBe(0);
    expect(await outcome(delivery(r, {}, B))).toMatch(/Foreign key/);
    expect(await outcome(version({ version: 9 }, B))).toMatch(/Foreign key/);
    expect(await outcome(delivery(r, { businessId: A.id }, B))).toMatch(/row-level security/);
    expect(await outcome(version({ version: 9, businessId: A.id }, B))).toMatch(
      /row-level security/,
    );
  });
});

describe('the backfill', () => {
  it('gives every saved report of every firm version 1, as a role row security applies to', async () => {
    const mine = await definition(A, {
      name: 'Fixed',
      description: 'Q1',
      dateRule: 'FIXED',
      datePreset: null,
      dateFrom: new Date('2026-01-01'),
      dateTo: new Date('2026-03-31'),
      filters: [{ logic: 'AND', conditions: [], groups: [] }],
      archivedAt: now,
    });
    const theirs = await definition(B);
    const sql = readFileSync(
      fileURLToPath(
        new URL(
          '../prisma/migrations/20261227150100_fir86_report_deliveries_versions/migration.sql',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const backfill = sql.slice(sql.indexOf('-- ---------- Backfill'));
    // Everything below is rolled back, the role included.
    const role = `backfill_${randomUUID().slice(0, 8)}`;
    const db = new pg.Client({ connectionString: urls.owner });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query('DELETE FROM report_definition_versions');
      await db.query(`CREATE ROLE ${role} NOSUPERUSER NOBYPASSRLS`);
      await db.query(`GRANT ALL ON SCHEMA public TO ${role}`);
      await db.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`);
      await db.query(`ALTER TABLE report_definitions OWNER TO ${role}`);
      await db.query(`ALTER TABLE report_definition_versions OWNER TO ${role}`);
      await db.query(`SET LOCAL ROLE ${role}`);
      await db.query(backfill);
      await db.query('RESET ROLE');
      const { rows } = await db.query<{ id: string; firm: string; v: number; definition: object }>(
        `SELECT definition_id AS id, business_id AS firm, version AS v, definition
           FROM report_definition_versions WHERE definition_id = ANY ($1::uuid[])`,
        [[mine.id, theirs.id]],
      );
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === theirs.id)).toMatchObject({ firm: B.id, v: 1 });
      expect(rows.find((r) => r.id === mine.id)).toEqual({
        id: mine.id,
        firm: A.id,
        v: 1,
        definition: {
          category: 'FINANCIAL',
          dataSource: 'invoices_payments',
          description: 'Q1',
          columns: ['client_name', 'amount'],
          filters: [{ logic: 'AND', conditions: [], groups: [] }],
          groupBy: null,
          sortBy: null,
          sortDescending: false,
          showTotals: false,
          showLegend: true,
          showPercentage: false,
          includeComparison: false,
          compareTo: null,
          dateRule: 'FIXED',
          datePreset: null,
          dateFrom: '2026-01-01',
          dateTo: '2026-03-31',
          chartType: 'auto',
          showDataLabels: false,
          includeTaxRevenue: false,
        },
      });
      const { rows: missing } = await db.query(
        `SELECT 1 FROM report_definitions d WHERE NOT EXISTS
           (SELECT 1 FROM report_definition_versions v WHERE v.definition_id = d.id)`,
      );
      expect(missing).toEqual([]);
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });
});
