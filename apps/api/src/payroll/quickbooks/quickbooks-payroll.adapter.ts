import { createHash } from 'node:crypto';
import {
  type AdapterCheck,
  type AdapterConnection,
  AdapterError,
  type AdapterRecordResult,
  type ProviderAdapter,
} from '../../integrations/provider-adapter.js';
import { type SecretStore, secretRefOf } from '../../integrations/secret-store.js';
import type {
  ImportSource,
  ImportTarget,
  PayrollImporter,
} from '../provider-import/payroll-importer.js';
import { parseRecordRef, type ProviderPayroll } from '../provider-import/provider-payroll.js';
import { type IntuitClient, type IntuitTokens, parseTokens } from './intuit-client.js';
import {
  CHANGED_PAYSLIPS_QUERY,
  Company,
  COMPANY_QUERY,
  EMPLOYEES_QUERY,
  EmployeesPage,
  mapEmployees,
  mapPayrolls,
  PAYSLIPS_QUERY,
  PayslipsPage,
  type RecordsPage,
  runIdOf,
} from './quickbooks-payroll.map.js';

const PROVIDER = 'quickbooks_payroll';
const NAME = 'QuickBooks Payroll';

/** Intuit's most per page of employees; full payslips are large, so fewer of them. */
const EMPLOYEES_PER_PAGE = 50;
const PAYSLIPS_PER_PAGE = 25;
const CHANGED_PER_PAGE = 50;
/** Payroll runs, or employees, named in one query. */
const IDS_PER_QUERY = 20;
/** Past this many pages something is wrong (a cursor that never ends). */
const MAX_PAGES = 1_000;
/** A change stamped just before the last sync read it is read again; matching drops the repeat. */
const OVERLAP_MS = 10 * 60_000;

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

/** One company's session: its queries with a token that is renewed when it has to be. */
interface Session {
  companyId: string;
  query(query: string, variables?: Record<string, unknown>): Promise<unknown>;
}

/**
 * QuickBooks Payroll through Intuit's Workforce API: reads one company's employees and approved
 * payrolls into the payroll client it belongs to. Read only: Intuit offers no way to run or submit
 * a payroll, no contractors, no full-time or part-time, no onboarding progress and no tax forms or
 * filings, so none of that is here and the catalog entry says so.
 */
export class QuickBooksPayrollAdapter implements ProviderAdapter {
  readonly provider = PROVIDER;
  readonly onePayrollClient = true;
  /** A renewal under way, per connection: a test beside a sync must not spend the token twice. */
  private readonly renewals = new Map<string, Promise<IntuitTokens>>();

  constructor(
    private readonly intuit: IntuitClient,
    private readonly secrets: SecretStore,
    private readonly importer: PayrollImporter,
  ) {}

  authorizeUrl(input: { redirectUri: string; state: string; scopes: string[] }): string {
    return this.intuit.authorizeUrl(input);
  }

  async exchange({ code, redirectUri }: { code: string; redirectUri: string }) {
    const tokens = await this.intuit.exchangeCode(code, redirectUri);
    const company = Company.safeParse(
      await this.intuit.query(tokens.accessToken, COMPANY_QUERY),
    ).data;
    if (!company) throw new AdapterError('sync_failed');
    return {
      secret: JSON.stringify({ ...tokens, companyId: company.id }),
      accountId: company.id,
      ...(company.name ? { accountLabel: company.name.slice(0, 200) } : {}),
    };
  }

  // ---------- Session ----------

  private async session(secret: string | null, connection: AdapterConnection): Promise<Session> {
    const ref = secretRefOf(connection.businessId, connection.id);
    // Intuit replaces the refresh token as it goes, so the store's is the one that works.
    let tokens = parseTokens((await this.secrets.get(ref)) ?? secret);
    const { companyId } = tokens;
    if (!companyId) throw new AdapterError('authorization_expired');
    tokens = await this.renew(ref, tokens, false);
    return {
      companyId,
      query: async (query, variables) => {
        const used = tokens.accessToken;
        try {
          return await this.intuit.query(used, query, variables);
        } catch (error) {
          if (!(error instanceof AdapterError) || error.code !== 'authorization_expired')
            throw error;
        }
        // Ended early: renewed once. Still refused after that, the firm took the access back.
        if (tokens.accessToken === used) tokens = await this.renew(ref, tokens, true);
        return this.intuit.query(tokens.accessToken, query, variables);
      },
    };
  }

  private renew(ref: string, tokens: IntuitTokens, force: boolean): Promise<IntuitTokens> {
    const running = this.renewals.get(ref);
    if (running) return running;
    const renewal = (async () => {
      const fresh = await this.intuit.renewed(tokens, force);
      if (!fresh) return tokens;
      // Disconnected meanwhile: its secret was removed and stays removed.
      if ((await this.secrets.get(ref)) !== null)
        await this.secrets.put(ref, JSON.stringify(fresh));
      return fresh;
    })().finally(() => this.renewals.delete(ref));
    this.renewals.set(ref, renewal);
    return renewal;
  }

  // ---------- Reading ----------

  private async pages(
    session: Session,
    query: string,
    page: (data: unknown) => RecordsPage | undefined,
    variables: { first: number; filter?: object },
  ): Promise<unknown[]> {
    const nodes: unknown[] = [];
    let after: string | null = null;
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const answer = page(await session.query(query, { ...variables, after }));
      if (!answer) throw new AdapterError('sync_failed');
      nodes.push(...(answer.edges ?? []).map((e) => e.node));
      if (!answer.pageInfo.hasNextPage) return nodes;
      const next = answer.pageInfo.endCursor ?? null;
      if (next === null || next === after) break;
      after = next;
    }
    // More to come and no way to it: what was read is not everything, so none of it is used.
    throw new AdapterError('sync_failed');
  }

  private employees(session: Session, filter: object = {}) {
    return this.pages(session, EMPLOYEES_QUERY, (d) => EmployeesPage.safeParse(d).data, {
      first: EMPLOYEES_PER_PAGE,
      filter,
    });
  }

  private payslips(session: Session, filter: object) {
    return this.pages(session, PAYSLIPS_QUERY, (d) => PayslipsPage.safeParse(d).data, {
      first: PAYSLIPS_PER_PAGE,
      filter,
    });
  }

  private async payslipsOfRuns(session: Session, runIds: readonly string[]) {
    const nodes: unknown[] = [];
    for (const sourceIds of chunks(runIds, IDS_PER_QUERY))
      nodes.push(...(await this.payslips(session, { sourceIds })));
    return nodes;
  }

  /** Payrolls paid since the start of last year: the tax year being closed and the current one. */
  private async payslipsSince(session: Session, since: Date | null) {
    const payDate = {
      dateRange: { gte: `${new Date().getUTCFullYear() - 1}-01-01` },
    };
    if (!since) return this.payslips(session, { payDate });
    const changed = await this.pages(
      session,
      CHANGED_PAYSLIPS_QUERY,
      (d) => PayslipsPage.safeParse(d).data,
      {
        first: CHANGED_PER_PAGE,
        filter: { payDate, modifiedAfter: new Date(since.getTime() - OVERLAP_MS).toISOString() },
      },
    );
    // Every payslip of a changed payroll is read, changed or not: a run is imported whole.
    const runs = [...new Set(changed.map(runIdOf).filter((id) => id !== null))];
    return [
      ...changed.filter((node) => runIdOf(node) === null),
      ...(await this.payslipsOfRuns(session, runs)),
    ];
  }

  private assemble(employeeNodes: unknown[], payslipNodes: unknown[]): ProviderPayroll {
    const employees = mapEmployees(employeeNodes);
    const payrolls = mapPayrolls(payslipNodes, employees.schedules);
    const known = new Set([...employees.workers, ...employees.unusable].map((w) => w.externalId));
    return {
      // Someone paid but no longer listed as an employee is known from their payslip.
      workers: [...employees.workers, ...payrolls.workers.filter((w) => !known.has(w.externalId))],
      runs: payrolls.runs,
      unusable: [...employees.unusable, ...payrolls.unusable],
    };
  }

  private source = (connection: AdapterConnection): ImportSource => ({
    businessId: connection.businessId,
    connectionId: connection.id,
    providerName: NAME,
  });

  private company = (session: Session) =>
    createHash('sha256').update(`${PROVIDER}:${session.companyId}`).digest('hex').slice(0, 32);

  private async everythingSince(session: Session, target: ImportTarget): Promise<ProviderPayroll> {
    return this.assemble(
      await this.employees(session),
      await this.payslipsSince(session, target.since),
    );
  }

  // ---------- The adapter ----------

  async test(secret: string | null, connection: AdapterConnection): Promise<AdapterCheck[]> {
    const failed = (key: AdapterCheck['key'], message: string): AdapterCheck[] => [
      ...(key === 'AUTHENTICATION' ? [] : [{ key: 'AUTHENTICATION' as const, ok: true }]),
      { key, ok: false, message },
    ];
    try {
      const session = await this.session(secret, connection);
      const company = Company.safeParse(await session.query(COMPANY_QUERY)).data;
      if (company?.id !== session.companyId)
        return failed('API', 'QuickBooks answered for another company');
      await session.query(EMPLOYEES_QUERY, { first: 1, after: null, filter: {} });
      await session.query(CHANGED_PAYSLIPS_QUERY, {
        first: 1,
        after: null,
        filter: { payDate: { preset: 'LATEST_PAY_DATE' } },
      });
      return (['AUTHENTICATION', 'API', 'PERMISSIONS'] as const).map((key) => ({ key, ok: true }));
    } catch (error) {
      const code = error instanceof AdapterError ? error.code : 'sync_failed';
      if (code === 'authorization_expired')
        return failed('AUTHENTICATION', 'QuickBooks needs you to sign in again');
      if (code === 'permission_missing')
        return failed('PERMISSIONS', 'QuickBooks does not let Firmivra read payroll');
      return failed(
        'API',
        code === 'rate_limited'
          ? 'QuickBooks is limiting requests. Try again in a few minutes'
          : 'QuickBooks did not answer as expected',
      );
    }
  }

  async sync({ secret, connection }: { secret: string | null; connection: AdapterConnection }) {
    const startedAt = new Date();
    const session = await this.session(secret, connection);
    const source = this.source(connection);
    const company = this.company(session);
    const target = await this.importer.target(source, company);
    if (target.onHold) return { records: 0, failed: 0, results: [] };
    // Everything is read before anything is written: an outage half-way leaves no half import.
    const payroll = await this.everythingSince(session, target);
    const results = await this.importer.import(source, target, payroll, {
      startedAt,
      company,
      full: true,
    });
    return { records: results.length, failed: results.filter((r) => r.errorCode).length, results };
  }

  async retry({
    secret,
    connection,
    records,
  }: Parameters<NonNullable<ProviderAdapter['retry']>>[0]) {
    const session = await this.session(secret, connection);
    const source = this.source(connection);
    const company = this.company(session);
    const target = await this.importer.target(source, company);
    const refs = records.map((r) => ({ record: r, ref: parseRecordRef(r.externalId) }));
    const idsOf = (kind: 'employee' | 'run') =>
      refs.flatMap(({ ref }) => (ref?.kind === kind ? [ref.externalId] : []));
    let done = new Map<string | null | undefined, AdapterRecordResult>();
    if (!target.onHold) {
      const payslips = await this.payslipsOfRuns(session, idsOf('run'));
      const people = [
        ...new Set([
          ...idsOf('employee'),
          ...mapPayrolls(payslips, new Map()).workers.map((w) => w.externalId),
        ]),
      ];
      const employees: unknown[] = [];
      for (const ids of chunks(people, IDS_PER_QUERY))
        employees.push(...(await this.employees(session, { employeeId: { in: ids } })));
      const results = await this.importer.import(
        source,
        target,
        this.assemble(employees, payslips),
        { startedAt: new Date(), company, full: false },
      );
      done = new Map(results.map((r) => [r.externalId, r]));
    }
    return {
      results: records.map((record) => ({
        // QuickBooks no longer gives it (deleted, or taken back to a draft).
        ...(done.get(record.externalId) ?? {
          externalId: record.externalId,
          localId: record.localId,
          action: record.action,
          errorCode: target.onHold ? ('sync_failed' as const) : ('record_missing' as const),
        }),
        recordId: record.id,
      })),
    };
  }

  async preview({ secret, connection }: { secret: string | null; connection: AdapterConnection }) {
    const session = await this.session(secret, connection);
    const source = this.source(connection);
    const target = await this.importer.target(source, this.company(session));
    // As the sync itself: nothing comes in while the service is on hold.
    if (target.onHold) return { adds: 0, updates: 0, skips: 0, duplicates: 0 };
    const payroll = await this.everythingSince(session, target);
    return this.importer.preview(source, target, payroll);
  }

  async completedPayrolls({
    secret,
    connection,
    payFrom,
    payTo,
  }: Parameters<NonNullable<ProviderAdapter['completedPayrolls']>>[0]): Promise<ProviderPayroll> {
    const session = await this.session(secret, connection);
    // The company is checked as a sync checks it: never one company's pay beside another's.
    await this.importer.target(this.source(connection), this.company(session));
    const payslips = await this.payslips(session, {
      payDate: { dateRange: { gte: payFrom, lte: payTo } },
    });
    return this.assemble([], payslips);
  }

  async revoke(secret: string | null, connection: AdapterConnection): Promise<void> {
    const stored = await this.secrets.get(secretRefOf(connection.businessId, connection.id));
    await this.intuit.revoke(parseTokens(stored ?? secret));
  }
}
