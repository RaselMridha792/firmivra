import type { CreatePayrollWorkerRequest } from '@firmivra/types';

/**
 * Review 3 (Worker Setup & Hours, Flow-N6): reads a roster CSV into payroll worker requests. Each
 * row becomes a worker with the status Onboarding Pending (PENDING_SETUP), or a reason to fix the
 * row in the file. Nothing here saves: the Import roster dialog adds the ready rows.
 */

export const MAX_ROWS = 200;
export const TEMPLATE = [
  'Name,Type,Pay type,Rate,Department,Job title,Start date',
  'Jamie Example,Full-time,Salary,52000,Operations,Office Manager,2026-01-05',
  'Riley Example,Part-time,Hourly,18.50,Front Desk,Receptionist,2026-02-02',
  'Morgan Example,Contractor,Hourly,45,,Consultant,',
].join('\r\n');

/** Parses CSV text: quoted cells, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');
const COLUMNS: Record<string, keyof Parsed> = {
  name: 'displayName',
  fullname: 'displayName',
  employee: 'displayName',
  worker: 'displayName',
  employeename: 'displayName',
  workername: 'displayName',
  type: 'type',
  workertype: 'type',
  employmenttype: 'type',
  paytype: 'payType',
  rate: 'rate',
  payrate: 'rate',
  hourlyrate: 'rate',
  salary: 'rate',
  department: 'department',
  jobtitle: 'jobTitle',
  title: 'jobTitle',
  startdate: 'startedOn',
  hiredate: 'startedOn',
  started: 'startedOn',
};

interface Parsed {
  displayName: string;
  type: string;
  payType: string;
  rate: string;
  department: string;
  jobTitle: string;
  startedOn: string;
}

export interface RosterRow {
  line: number;
  name: string;
  body?: CreatePayrollWorkerRequest;
  problem?: string;
}

const workerType = (v: string): CreatePayrollWorkerRequest['workerType'] | null => {
  const k = key(v);
  if (['fulltime', 'ft', 'employee', 'w2'].includes(k)) return 'FULL_TIME';
  if (['parttime', 'pt'].includes(k)) return 'PART_TIME';
  if (['contractor', 'independentcontractor', '1099', 'c'].includes(k) || v.trim() === '1099')
    return 'CONTRACTOR';
  return null;
};
const payType = (v: string): NonNullable<CreatePayrollWorkerRequest['payType']> | null => {
  const k = key(v);
  if (k === 'hourly' || k === 'hour') return 'HOURLY';
  if (k === 'salary' || k === 'salaried') return 'SALARY';
  if (k === 'commission') return 'COMMISSION';
  return null;
};
const isoDay = (v: string): string | null => {
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) return null;
  return `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
};

/** Turns the file's rows into worker requests, or a reason per row. */
export function rosterRows(table: string[][]): { rows: RosterRow[]; error?: string } {
  if (table.length < 2) return { rows: [], error: 'The file has no worker rows under its header.' };
  const header = table[0]!.map((h) => COLUMNS[key(h)]);
  if (!header.includes('displayName') || !header.includes('type')) {
    return { rows: [], error: 'The first row must name the columns, with at least Name and Type.' };
  }
  if (table.length - 1 > MAX_ROWS) {
    return { rows: [], error: `Import up to ${MAX_ROWS} workers at a time.` };
  }
  const rows = table.slice(1).map((cells, i): RosterRow => {
    const p: Partial<Parsed> = {};
    header.forEach((field, c) => {
      if (field && p[field] === undefined) p[field] = (cells[c] ?? '').trim();
    });
    const line = i + 2;
    const name = p.displayName ?? '';
    if (!name) return { line, name: '(no name)', problem: 'Add the worker’s name.' };
    if (name.length > 200)
      return { line, name, problem: 'The name is longer than 200 characters.' };
    const type = workerType(p.type ?? '');
    if (!type) return { line, name, problem: 'Type must be Full-time, Part-time or Contractor.' };
    const pay = p.payType ? payType(p.payType) : null;
    if (p.payType && !pay)
      return { line, name, problem: 'Pay type must be Hourly, Salary or Commission.' };
    let rateCents: number | undefined;
    if (p.rate) {
      const n = Number(p.rate.replace(/[$,\s]/g, ''));
      if (!Number.isFinite(n) || n < 0) return { line, name, problem: 'The rate is not a number.' };
      if (!pay) return { line, name, problem: 'Add a pay type for the rate.' };
      rateCents = Math.round(n * 100);
    }
    let startedOn: string | undefined;
    if (p.startedOn) {
      const day = isoDay(p.startedOn);
      if (!day) return { line, name, problem: 'Write the start date as YYYY-MM-DD or MM/DD/YYYY.' };
      startedOn = day;
    }
    const body: CreatePayrollWorkerRequest = {
      displayName: name,
      workerType: type,
      status: 'PENDING_SETUP',
      ...(pay ? { payType: pay } : {}),
      ...(rateCents !== undefined ? { rateCents } : {}),
      ...(p.department ? { department: p.department.slice(0, 100) } : {}),
      ...(p.jobTitle ? { jobTitle: p.jobTitle.slice(0, 100) } : {}),
      ...(startedOn ? { startedOn } : {}),
      changeNote: 'Imported from a roster file',
    };
    return { line, name, body };
  });
  return { rows };
}
