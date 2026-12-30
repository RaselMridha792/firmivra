// A stand-in for Intuit in tests: a real HTTP server on 127.0.0.1 with the OAuth token and revoke
// endpoints and the Workforce GraphQL queries QuickBooks Payroll's adapter sends, answering in the
// shapes of Intuit's documentation. `http` sends the adapter's requests here instead of to Intuit,
// so nothing ever leaves the machine. Synthetic data only.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderHttp } from '../src/integrations/safe-http.js';

export interface FakeEmployee {
  id: string;
  firstName: string;
  lastName: string;
  active?: boolean;
  detailedStatus?: string;
  jobTitle?: string | null;
  frequency?: string;
}
export interface FakePayslip {
  id: string;
  sourceId: string;
  employeeId: string;
  period: [string, string];
  payDate: string;
  /** Null: not approved yet. */
  approved?: string | null;
  regular: number;
  overtime?: number;
  bonus?: number;
  hours: number;
  hoursSource?: string;
  employeeTax: number;
  employerTax: number;
  deduction?: number;
  employerContribution?: number;
  /** Paid on top of gross pay. */
  reimbursement?: number;
  modified?: string;
  /** Left out of the answer, to make a payslip that cannot be read. */
  broken?: boolean;
}

const money = (value: number) => ({ currentAmount: { value: value.toFixed(2), currency: 'USD' } });

export class FakeIntuit {
  company = { id: '9130350000001234', name: 'Fake Bakery LLC' };
  employees: FakeEmployee[] = [];
  payslips: FakePayslip[] = [];
  /** What the next GraphQL requests answer instead: an HTTP status, or a GraphQL error code. */
  fail: { status?: number; code?: string; after?: number } | null = null;
  /** Refresh tokens Intuit no longer takes. */
  revoked = new Set<string>();
  /** Access tokens that have ended. */
  expired = new Set<string>();
  readonly requests: { path: string; query?: string; variables?: Record<string, unknown> }[] = [];
  readonly pageSizes: number[] = [];
  refreshes = 0;
  private serial = 0;
  private current = { access: '', refresh: '' };
  private server: Server | undefined;

  readonly http: ProviderHttp = {
    exchange: async (url, headers, body) => {
      const { port } = this.server!.address() as AddressInfo;
      const { hostname, pathname } = new URL(url);
      const res = await fetch(`http://127.0.0.1:${port}/${hostname}${pathname}`, {
        method: 'POST',
        headers,
        body,
      });
      return { status: res.status, body: await res.text(), failure: null };
    },
  };

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.answer(req).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => this.server!.listen(0, '127.0.0.1', done));
  }
  async stop(): Promise<void> {
    await new Promise((done) => this.server?.close(done));
  }

  private async answer(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const path = req.url ?? '';
    if (path === '/oauth.platform.intuit.com/oauth2/v1/tokens/bearer') {
      this.requests.push({ path });
      return this.token(req, new URLSearchParams(text));
    }
    if (path === '/developer.api.intuit.com/v2/oauth2/tokens/revoke') {
      this.requests.push({ path });
      this.revoked.add((JSON.parse(text) as { token: string }).token);
      return { status: 200, body: {} };
    }
    if (path !== '/qb.api.intuit.com/graphql') return { status: 404, body: {} };
    const { query, variables } = JSON.parse(text) as {
      query: string;
      variables: Record<string, unknown>;
    };
    this.requests.push({ path, query, variables });
    const bearer = (req.headers.authorization ?? '').replace('Bearer ', '');
    if (bearer !== this.current.access || this.expired.has(bearer))
      return { status: 401, body: { error: 'fake detail that must not leak' } };
    if (this.fail) {
      if (this.fail.after) this.fail.after -= 1;
      else if (this.fail.code)
        return {
          status: 200,
          body: {
            data: null,
            errors: [{ message: 'fake detail', extensions: { errorCode: this.fail.code } }],
          },
        };
      else return { status: this.fail.status!, body: { message: 'fake detail' } };
    }
    return { status: 200, body: { data: this.data(query, variables) } };
  }

  private token(req: IncomingMessage, form: URLSearchParams) {
    const basic = Buffer.from('fake-client-id:fake-client-secret').toString('base64');
    if (req.headers.authorization !== `Basic ${basic}`)
      return { status: 401, body: { error: 'invalid_client' } };
    const refresh = form.get('refresh_token');
    const good =
      form.get('grant_type') === 'authorization_code'
        ? form.get('code') === 'good'
        : refresh === this.current.refresh && !this.revoked.has(refresh);
    if (!good) return { status: 400, body: { error: 'invalid_grant' } };
    if (refresh) this.refreshes += 1;
    this.serial += 1;
    this.current = {
      access: `fake-access-${this.serial}`,
      refresh: `fake-refresh-${this.serial}`,
    };
    return {
      status: 200,
      body: {
        token_type: 'bearer',
        expires_in: 3600,
        access_token: this.current.access,
        refresh_token: this.current.refresh,
        x_refresh_token_expires_in: 8_640_000,
      },
    };
  }

  /** The access token now in use stops working. */
  expireAccess() {
    this.expired.add(this.current.access);
  }
  /** The firm took the access back in QuickBooks. */
  revokeAccess() {
    this.expireAccess();
    this.revoked.add(this.current.refresh);
  }

  private data(query: string, v: Record<string, unknown>): unknown {
    if (query.includes('payrollEmployerInfo'))
      return {
        payrollEmployerInfo: {
          intuitAccountId: this.company.id,
          businessInfo: { displayName: this.company.name, name: { legalName: null } },
        },
      };
    if (query.includes('workerManagementEmployees')) {
      const only = (v['filter'] as { employeeId?: { in: string[] } }).employeeId?.in;
      const found = this.employees.filter((e) => !only || only.includes(e.id));
      return {
        workerManagementEmployees: this.page(
          found.map((e) => this.employee(e)),
          v,
        ),
      };
    }
    const f = v['filter'] as {
      sourceIds?: string[];
      modifiedAfter?: string;
      payDate?: { dateRange?: { gte?: string; lte?: string } };
    };
    const range = f.payDate?.dateRange;
    const found = this.payslips.filter(
      (p) =>
        (!f.sourceIds || f.sourceIds.includes(p.sourceId)) &&
        (!f.modifiedAfter || (p.modified ?? '2020-01-01') > f.modifiedAfter) &&
        (!range?.gte || p.payDate >= range.gte) &&
        (!range?.lte || p.payDate <= range.lte),
    );
    return {
      payrollPayslips: this.page(
        found.map((p) => this.payslip(p)),
        v,
      ),
    };
  }

  private page(nodes: unknown[], v: Record<string, unknown>) {
    const first = Number(v['first']);
    this.pageSizes.push(first);
    const start = v['after'] ? Number(v['after']) : 0;
    const end = start + first;
    return {
      edges: nodes.slice(start, end).map((node) => ({ node })),
      pageInfo: { hasNextPage: end < nodes.length, endCursor: String(end) },
    };
  }

  private employee(e: FakeEmployee) {
    return {
      id: e.id,
      firstName: e.firstName,
      middleName: null,
      lastName: e.lastName,
      employmentStatus: { active: e.active ?? true, detailedStatus: e.detailedStatus ?? 'ACTIVE' },
      employmentDetail: { hireDate: '2024-06-01', jobTitle: e.jobTitle ?? null },
      payrollEmployeeDetails: { paySchedule: { frequency: e.frequency ?? 'EVERY_OTHER_WEEK' } },
    };
  }

  private payslip(p: FakePayslip) {
    const e = this.employees.find((x) => x.id === p.employeeId);
    const gross = p.regular + (p.overtime ?? 0) + (p.bonus ?? 0);
    const item = (name: string, amount: number, hours: number | null) => ({
      employeeCompensation: { employerCompensation: { name } },
      calculatedCompensationAccumulationAmount: money(amount),
      calculatedCompensationDetail: { hours, source: hours ? (p.hoursSource ?? null) : null },
    });
    return {
      id: p.id,
      sourceId: p.sourceId,
      approvedDateTime: p.approved === undefined ? `${p.payDate}T10:00:00.000Z` : p.approved,
      payDate: p.payDate,
      payPeriod: {
        beginDate: `${p.period[0]}T00:00:00.000Z`,
        endDate: `${p.period[1]}T00:00:00.000Z`,
      },
      employee: {
        id: p.employeeId,
        firstName: e?.firstName ?? 'Fake',
        middleName: null,
        lastName: e?.lastName ?? 'Former',
      },
      grossPay: p.broken ? null : { currentAmount: gross.toFixed(2) },
      netPay: {
        value: (gross - p.employeeTax - (p.deduction ?? 0) + (p.reimbursement ?? 0)).toFixed(2),
        currency: 'USD',
      },
      employeeTaxes: [{ accumulationAmount: money(p.employeeTax) }],
      employerTaxes: [{ accumulationAmount: money(p.employerTax) }],
      deductions: [
        {
          employeeContributionAccumulationAmount: money(p.deduction ?? 0),
          employerContributionAccumulationAmount: money(p.employerContribution ?? 0),
        },
      ],
      compensations: [
        item('Regular Pay', p.regular, p.hours),
        ...(p.overtime ? [item('Overtime Pay', p.overtime, 2)] : []),
        ...(p.bonus ? [item('Holiday Bonus', p.bonus, null)] : []),
      ],
    };
  }
}
